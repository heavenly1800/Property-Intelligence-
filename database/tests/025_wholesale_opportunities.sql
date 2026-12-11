-- Regression test for a disposable, migrated PostgreSQL database.
-- Run as a local test administrator. All data is synthetic and rolled back.
BEGIN;

SELECT set_config('request.jwt.claim.role', 'service_role', true);
INSERT INTO auth.users (id) VALUES
('46000000-0000-0000-0000-000000000001'),
('46000000-0000-0000-0000-000000000002'),
('46000000-0000-0000-0000-000000000003');
INSERT INTO public.organizations (organization_id, name, slug) VALUES
('47000000-0000-0000-0000-000000000001', 'Fixture A', 'wholesale-fixture-a'),
('47000000-0000-0000-0000-000000000002', 'Fixture B', 'wholesale-fixture-b');
INSERT INTO public.organization_members (organization_id, user_id, role, status) VALUES
('47000000-0000-0000-0000-000000000001', '46000000-0000-0000-0000-000000000001', 'owner', 'active'),
('47000000-0000-0000-0000-000000000002', '46000000-0000-0000-0000-000000000002', 'owner', 'active'),
('47000000-0000-0000-0000-000000000001', '46000000-0000-0000-0000-000000000003', 'viewer', 'active');

INSERT INTO public.properties (property_id, organization_id, address, city, state, owner_name, asking_price)
VALUES ('WHOLESALE-MANUAL-FIXTURE', '47000000-0000-0000-0000-000000000001',
        '25 North Main Street, Apt 2, Toledo, OH 43601', 'Toledo', 'OH', 'Existing manual owner', 90000);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '46000000-0000-0000-0000-000000000001', true);
SELECT set_config('request.headers', '{"x-organization-id":"47000000-0000-0000-0000-000000000001"}', true);

DO $$
DECLARE
    result record;
    saved text;
BEGIN
    SELECT * INTO result FROM public.save_wholesale_opportunity(
        '48000000-0000-0000-0000-000000000001', 'manual-source',
        '{"address":"25 N. Main St #2","city":"Toledo","state":"OH","asking_price":20000}',
        '{}', '{}', '{}', '{}', '{}', 'This must not replace existing notes'
    );
    IF result.created OR result.has_analysis OR result.property_id <> 'WHOLESALE-MANUAL-FIXTURE' THEN
        RAISE EXCEPTION 'Normalized address and unit did not match the existing CRM property';
    END IF;
    IF EXISTS (SELECT FROM public.properties WHERE property_id = 'WHOLESALE-MANUAL-FIXTURE'
               AND (owner_name <> 'Existing manual owner' OR asking_price <> 90000)) THEN
        RAISE EXCEPTION 'Duplicate save changed existing CRM research';
    END IF;

    SELECT * INTO result FROM public.save_wholesale_opportunity(
        '48000000-0000-0000-0000-000000000002', 'shared-source',
        '{"address":"25 N Main St Unit 3","city":"Toledo","state":"OH","asking_price":75000}',
        '{"source":"fixture"}', '{}', '{"assumptions":{"value":100000}}',
        '{"assumptions":{"value":120000}}', ARRAY['Review comparable sales'], 'Initial acquisition note'
    );
    saved := result.property_id;
    IF NOT result.created OR NOT result.has_analysis THEN
        RAISE EXCEPTION 'A different unit should be saved separately';
    END IF;

    SELECT * INTO result FROM public.save_wholesale_opportunity(
        '48000000-0000-0000-0000-000000000003', 'SHARED-SOURCE',
        '{"address":"Unrelated Address","city":"Toledo","state":"OH"}',
        '{}', '{}', '{}', '{}', '{}', 'Duplicate note'
    );
    IF result.created OR NOT result.has_analysis OR result.property_id <> saved THEN
        RAISE EXCEPTION 'Provider ID did not deduplicate case-insensitively';
    END IF;
    IF (SELECT count(*) FROM public.property_notes WHERE property_id = saved) <> 1 THEN
        RAISE EXCEPTION 'Initial acquisition note missing or duplicated';
    END IF;

    UPDATE public.wholesale_opportunities SET current_underwriting = '{"assumptions":{"value":123000}}', version = 2
    WHERE property_id = saved AND version = 1;
    IF NOT EXISTS (SELECT FROM public.wholesale_opportunities WHERE property_id = saved
        AND current_underwriting->'assumptions'->>'value' = '123000'
        AND original_underwriting->'assumptions'->>'value' = '100000') THEN
        RAISE EXCEPTION 'Editing assumptions modified imported underwriting';
    END IF;
    BEGIN
        UPDATE public.wholesale_opportunities SET original_underwriting = '{}' WHERE property_id = saved;
        RAISE EXCEPTION 'Original underwriting must be immutable for authenticated users';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    UPDATE public.properties SET workflow_stage = 'QUALIFIED' WHERE property_id = saved;
    UPDATE public.properties SET workflow_stage = 'CONTACT_PENDING' WHERE property_id = saved;
    UPDATE public.properties SET workflow_stage = 'CONTACTED' WHERE property_id = saved;
    UPDATE public.properties SET workflow_stage = 'REJECTED' WHERE property_id = saved;
END $$;

SELECT set_config('request.jwt.claim.sub', '46000000-0000-0000-0000-000000000002', true);
SELECT set_config('request.headers', '{"x-organization-id":"47000000-0000-0000-0000-000000000002"}', true);
DO $$
DECLARE result record;
BEGIN
    IF EXISTS (SELECT FROM public.wholesale_opportunities WHERE provider_property_id = 'shared-source') THEN
        RAISE EXCEPTION 'Organization B observed organization A data';
    END IF;
    UPDATE public.wholesale_opportunities SET current_underwriting = '{}' WHERE provider_property_id = 'shared-source';
    IF FOUND THEN RAISE EXCEPTION 'Organization B updated organization A data'; END IF;
    SELECT * INTO result FROM public.save_wholesale_opportunity(
        '48000000-0000-0000-0000-000000000002', 'shared-source',
        '{"address":"25 N Main St Unit 3","city":"Toledo","state":"OH"}', '{}', '{}', '{}', '{}', '{}', NULL
    );
    IF NOT result.created THEN RAISE EXCEPTION 'A different organization must have its own property'; END IF;
END $$;

SELECT set_config('request.jwt.claim.sub', '46000000-0000-0000-0000-000000000003', true);
SELECT set_config('request.headers', '{"x-organization-id":"47000000-0000-0000-0000-000000000001"}', true);
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM public.wholesale_opportunities WHERE provider_property_id = 'shared-source') THEN
        RAISE EXCEPTION 'The viewer should be able to read its organization';
    END IF;
    UPDATE public.wholesale_opportunities SET current_underwriting = '{}' WHERE provider_property_id = 'shared-source';
    IF FOUND THEN RAISE EXCEPTION 'The viewer unexpectedly updated underwriting'; END IF;
    BEGIN
        PERFORM public.save_wholesale_opportunity(
            '48000000-0000-0000-0000-000000000005', 'unauthorized-source',
            '{"address":"10 Lake St","city":"Toledo","state":"OH"}', '{}', '{}', '{}', '{}', '{}', NULL
        );
        RAISE EXCEPTION 'The viewer unexpectedly saved a CRM property';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END $$;

ROLLBACK;
