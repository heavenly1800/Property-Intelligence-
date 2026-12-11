-- Read-only staging release checks. Use only the approved staging connection
-- after migration 025. Compare counts and budget with the pre-migration baseline.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';

SELECT current_database() AS database_name, current_setting('server_version') AS server_version;

SELECT relrowsecurity AS rls_enabled
FROM pg_class
WHERE oid = 'public.wholesale_opportunities'::regclass;

SELECT conname, contype, convalidated
FROM pg_constraint
WHERE conrelid IN ('public.wholesale_opportunities'::regclass, 'public.properties'::regclass)
  AND (conrelid = 'public.wholesale_opportunities'::regclass OR conname = 'properties_workflow_stage_check')
ORDER BY conname;

SELECT
    has_table_privilege('authenticated', 'public.wholesale_opportunities', 'SELECT') AS member_read,
    has_table_privilege('anon', 'public.wholesale_opportunities', 'SELECT') AS anonymous_read,
    has_table_privilege('authenticated', 'public.wholesale_opportunities', 'INSERT') AS member_insert,
    has_any_column_privilege('authenticated', 'public.wholesale_opportunities', 'UPDATE') AS member_update;

SELECT p.proname, p.prosecdef AS security_definer,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS backend_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS member_can_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anonymous_can_execute
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('require_wholesale_writer', 'save_wholesale_opportunity',
                   'update_wholesale_underwriting', 'reserve_wholesale_query')
ORDER BY p.proname;

SELECT
    has_table_privilege('service_role', 'public.organization_members', 'SELECT') AS membership_read,
    has_any_column_privilege('service_role', 'public.organization_members', 'UPDATE') AS membership_lock,
    has_table_privilege('service_role', 'public.properties', 'INSERT') AS property_insert,
    has_table_privilege('service_role', 'public.property_notes', 'INSERT') AS note_insert,
    has_table_privilege('service_role', 'public.property_activity', 'INSERT') AS activity_insert;

SELECT
    (SELECT count(*) FROM public.properties) AS properties,
    (SELECT count(*) FROM public.property_notes) AS property_notes,
    (SELECT count(*) FROM public.property_activity) AS property_activity,
    (SELECT count(*) FROM public.wholesale_opportunities) AS wholesale_opportunities,
    (SELECT count(*) FROM public.wholesale_request_claims) AS provider_claims;

SELECT id, used, 45 - used AS remaining, live_enabled FROM public.wholesale_api_budget;

-- Replace these keys with the approved staging cache's market before running.
SELECT query, fetched, jsonb_array_length(payload) AS record_count
FROM public.wholesale_rentcast_cache
WHERE query IN (
    'listings/sale?city=Toledo&limit=500&propertyType=Single+Family&state=OH&status=Active',
    'properties?city=Toledo&limit=500&propertyType=Single+Family&saleDateRange=180&state=OH'
)
ORDER BY query;

ROLLBACK;
