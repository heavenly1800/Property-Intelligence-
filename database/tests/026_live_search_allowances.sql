-- Disposable CI database only. Verify migrated owners, least privilege and
-- the one-shot conditional update without calling a provider.
BEGIN;
DO $$
BEGIN
    IF (SELECT count(*) FROM public.wholesale_live_search_allowances WHERE remaining = -1) <> 2
       OR EXISTS (SELECT FROM public.wholesale_live_search_allowances WHERE user_id = '46000000-0000-0000-0000-000000000003')
       OR has_table_privilege('authenticated', 'public.wholesale_live_search_allowances', 'SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege('anon', 'public.wholesale_live_search_allowances', 'SELECT,INSERT,UPDATE,DELETE')
       OR NOT has_table_privilege('service_role', 'public.wholesale_live_search_allowances', 'SELECT')
       OR NOT has_table_privilege('service_role', 'public.wholesale_live_search_allowances', 'UPDATE')
       OR has_table_privilege('service_role', 'public.wholesale_live_search_allowances', 'INSERT,DELETE') THEN
        RAISE EXCEPTION 'Unexpected live-search owner seed or permissions';
    END IF;
END $$;
INSERT INTO public.wholesale_live_search_allowances (user_id, remaining)
VALUES ('46000000-0000-0000-0000-000000000003', 1);
SET LOCAL ROLE service_role;
DO $$
DECLARE claimed integer;
BEGIN
    UPDATE public.wholesale_live_search_allowances SET remaining=0, consumed_at=now()
    WHERE user_id='46000000-0000-0000-0000-000000000003' AND remaining=1;
    GET DIAGNOSTICS claimed=ROW_COUNT;
    IF claimed <> 1 THEN RAISE EXCEPTION 'First authorized search denied'; END IF;
    UPDATE public.wholesale_live_search_allowances SET remaining=0, consumed_at=now()
    WHERE user_id='46000000-0000-0000-0000-000000000003' AND remaining=1;
    GET DIAGNOSTICS claimed=ROW_COUNT;
    IF claimed <> 0 THEN RAISE EXCEPTION 'Second search allowed'; END IF;
    IF NOT EXISTS (SELECT FROM public.wholesale_live_search_allowances
        WHERE user_id='46000000-0000-0000-0000-000000000001' AND remaining=-1)
        OR NOT EXISTS (SELECT FROM public.wholesale_api_budget WHERE id=1 AND used=10) THEN
        RAISE EXCEPTION 'Personal search claim changed owner or provider allowance';
    END IF;
END $$;
ROLLBACK;
