-- Run only on a disposable database seeded by 025_before_migration.sql.
-- All subsequent test writes are rolled back.
BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM public.properties WHERE property_id = 'WHOLESALE-MANUAL-FIXTURE'
                   AND owner_name = 'Existing manual owner' AND asking_price = 90000 AND workflow_stage = 'NEGOTIATING')
       OR NOT EXISTS (SELECT FROM public.property_notes
                     WHERE property_id = 'WHOLESALE-MANUAL-FIXTURE' AND body = 'Pre-migration note') THEN
        RAISE EXCEPTION 'Migration changed existing property or CRM data';
    END IF;
    IF NOT EXISTS (SELECT FROM public.wholesale_api_budget WHERE id = 1 AND used = 10 AND NOT live_enabled)
       OR NOT EXISTS (SELECT FROM public.wholesale_rentcast_cache
                      WHERE query = 'listings/sale?city=WholesaleFixture' AND payload = '[]'::jsonb)
       OR NOT has_function_privilege('service_role', 'public.reserve_wholesale_query(text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.reserve_wholesale_query(text)', 'EXECUTE')
       OR has_table_privilege('authenticated', 'public.wholesale_rentcast_cache', 'SELECT') THEN
        RAISE EXCEPTION 'Migration changed provider budget, cache or reservation privileges';
    END IF;
    IF has_table_privilege('anon', 'public.wholesale_opportunities', 'SELECT')
       OR has_table_privilege('authenticated', 'public.wholesale_opportunities', 'INSERT')
       OR has_any_column_privilege('authenticated', 'public.wholesale_opportunities', 'UPDATE')
       OR has_function_privilege('authenticated',
           'public.save_wholesale_opportunity(uuid,uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,jsonb,text[],text)', 'EXECUTE')
       OR has_function_privilege('authenticated',
           'public.update_wholesale_underwriting(uuid,uuid,text,integer,jsonb,text[])', 'EXECUTE') THEN
        RAISE EXCEPTION 'An untrusted database caller can bypass server validation';
    END IF;
END $$;

SET LOCAL ROLE service_role;
DO $$
DECLARE
    org_a constant uuid := '47000000-0000-0000-0000-000000000001';
    org_b constant uuid := '47000000-0000-0000-0000-000000000002';
    owner_a constant uuid := '46000000-0000-0000-0000-000000000001';
    owner_b constant uuid := '46000000-0000-0000-0000-000000000002';
    viewer_a constant uuid := '46000000-0000-0000-0000-000000000003';
    result record;
    saved text;
BEGIN
    SELECT * INTO STRICT result FROM public.save_wholesale_opportunity(
        org_a, owner_a, '48000000-0000-0000-0000-000000000001', 'manual-source',
        '{"address":"25 N. Main St #2","city":"Toledo","state":"OH","asking_price":20000}',
        '{}', '{}', '{}', '{}', '{}', 'This must not replace existing notes'
    );
    IF result.created OR result.has_analysis OR result.property_id <> 'WHOLESALE-MANUAL-FIXTURE' THEN
        RAISE EXCEPTION 'Normalized address and unit did not match the existing CRM property';
    END IF;
    IF NOT EXISTS (SELECT FROM public.properties WHERE property_id = 'WHOLESALE-MANUAL-FIXTURE'
                   AND owner_name = 'Existing manual owner' AND asking_price = 90000 AND workflow_stage = 'NEGOTIATING')
       OR (SELECT count(*) FROM public.property_notes WHERE property_id = 'WHOLESALE-MANUAL-FIXTURE') <> 1 THEN
        RAISE EXCEPTION 'Duplicate save changed existing CRM research or notes';
    END IF;

    -- The invalid JSON fails the snapshot constraint after the property INSERT.
    BEGIN
        PERFORM public.save_wholesale_opportunity(
            org_a, owner_a, '48000000-0000-0000-0000-000000000009', 'failed-save',
            '{"address":"77 Rollback Ave","city":"Toledo","state":"OH"}',
            '{}', '{}', '{}', '[]', '{}', 'Must roll back'
        );
        RAISE EXCEPTION 'Expected the invalid snapshot to abort the save';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF EXISTS (SELECT FROM public.properties WHERE address = '77 Rollback Ave')
       OR EXISTS (SELECT FROM public.wholesale_opportunities WHERE provider_property_id = 'failed-save') THEN
        RAISE EXCEPTION 'A failed save left a partial CRM record';
    END IF;

    SELECT * INTO STRICT result FROM public.save_wholesale_opportunity(
        org_a, owner_a, '48000000-0000-0000-0000-000000000002', 'shared-source',
        '{"address":"25 N Main St Unit 3","city":"Toledo","state":"OH","asking_price":75000}',
        '{"source":"fixture"}', '{}', '{"assumptions":{"value":100000}}',
        '{"assumptions":{"value":120000}}', ARRAY['Review comparable sales'], 'Initial acquisition note'
    );
    saved := result.property_id;
    IF NOT result.created OR NOT result.has_analysis THEN
        RAISE EXCEPTION 'A different unit should be saved separately';
    END IF;

    SELECT * INTO STRICT result FROM public.save_wholesale_opportunity(
        org_a, owner_a, '48000000-0000-0000-0000-000000000003', 'SHARED-SOURCE',
        '{"address":"Unrelated Address","city":"Toledo","state":"OH"}',
        '{}', '{}', '{}', '{}', '{}', 'Duplicate note'
    );
    IF result.created OR NOT result.has_analysis OR result.property_id <> saved THEN
        RAISE EXCEPTION 'Provider ID did not deduplicate case-insensitively';
    END IF;
    IF (SELECT count(*) FROM public.property_notes WHERE property_id = saved) <> 1
       OR (SELECT count(*) FROM public.property_activity WHERE property_id = saved) <> 1 THEN
        RAISE EXCEPTION 'Initial acquisition note or activity missing or duplicated';
    END IF;

    SELECT * INTO STRICT result FROM public.update_wholesale_underwriting(
        org_a, owner_a, saved, 1, '{"assumptions":{"value":123000}}', '{}'
    );
    IF result.version <> 2 OR result.updated_by <> owner_a
        OR result.current_underwriting->'assumptions'->>'value' <> '123000'
        OR result.original_underwriting->'assumptions'->>'value' <> '100000' THEN
        RAISE EXCEPTION 'Revision update lost attribution or changed imported underwriting';
    END IF;
    IF EXISTS (SELECT FROM public.update_wholesale_underwriting(org_a, owner_a, saved, 1, '{}', '{}'))
       OR EXISTS (SELECT FROM public.update_wholesale_underwriting(org_b, owner_b, saved, 2, '{}', '{}')) THEN
        RAISE EXCEPTION 'Stale revision or cross-organization RPC changed data';
    END IF;
    BEGIN
        PERFORM public.update_wholesale_underwriting(org_a, viewer_a, saved, 2, '{}', '{}');
        RAISE EXCEPTION 'Read-only member unexpectedly updated underwriting';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.save_wholesale_opportunity(
            org_a, owner_b, '48000000-0000-0000-0000-000000000005', 'unauthorized-source',
            '{"address":"10 Lake St","city":"Toledo","state":"OH"}', '{}', '{}', '{}', '{}', '{}', NULL
        );
        RAISE EXCEPTION 'A nonmember unexpectedly saved a CRM property';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    UPDATE public.properties SET workflow_stage = 'QUALIFIED' WHERE property_id = saved;
    UPDATE public.properties SET workflow_stage = 'CONTACT_PENDING' WHERE property_id = saved;
    UPDATE public.properties SET workflow_stage = 'CONTACTED' WHERE property_id = saved;
    UPDATE public.properties SET workflow_stage = 'REJECTED' WHERE property_id = saved;

    SELECT * INTO STRICT result FROM public.save_wholesale_opportunity(
        org_b, owner_b, '48000000-0000-0000-0000-000000000002', 'shared-source',
        '{"address":"25 N Main St Unit 3","city":"Toledo","state":"OH"}', '{}', '{}', '{}', '{}', '{}', NULL
    );
    IF NOT result.created OR result.property_id = saved THEN
        RAISE EXCEPTION 'A different organization must have its own property';
    END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '46000000-0000-0000-0000-000000000003', true);
SELECT set_config('request.headers', '{"x-organization-id":"47000000-0000-0000-0000-000000000001"}', true);
DO $$
BEGIN
    IF (SELECT count(*) FROM public.wholesale_opportunities WHERE provider_property_id = 'shared-source') <> 1 THEN
        RAISE EXCEPTION 'Viewer should see exactly its own organization record';
    END IF;
END $$;

SELECT set_config('request.jwt.claim.sub', '46000000-0000-0000-0000-000000000002', true);
-- Spoof the selected organization while keeping organization B's actor.
DO $$
BEGIN
    IF EXISTS (SELECT FROM public.wholesale_opportunities) THEN
        RAISE EXCEPTION 'Organization B observed organization A data';
    END IF;
END $$;

ROLLBACK;

DO $$
BEGIN
    IF EXISTS (SELECT FROM public.wholesale_opportunities WHERE provider_property_id = 'shared-source')
       OR EXISTS (SELECT FROM public.properties WHERE address = '25 N Main St Unit 3') THEN
        RAISE EXCEPTION 'Rollback left a CRM record behind';
    END IF;
END $$;
