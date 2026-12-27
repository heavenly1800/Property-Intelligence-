-- Disposable staging CI fixture only. No provider calls.
BEGIN;
DO $$
DECLARE
 actor uuid:='46000000-0000-0000-0000-000000000001'; other_owner uuid:='46000000-0000-0000-0000-000000000002';
 viewer uuid:='46000000-0000-0000-0000-000000000003'; org uuid:='47000000-0000-0000-0000-000000000001';
 q text:='listings/sale?city=RefreshFixture&limit=500&propertyType=Single+Family&state=OH&status=Active';
 recent text:='listings/sale?city=RecentFixture&limit=500&propertyType=Single+Family&state=OH&status=Active';
 cap_query text:='listings/sale?city=CapFixture&limit=500&propertyType=Condo&state=OH&status=Active';
 sale text:='properties?city=RefreshFixture&limit=500&propertyType=Single+Family&saleDateRange=180&state=OH';
 old_at timestamptz:=clock_timestamp()-interval '8 days'; recent_at timestamptz:=clock_timestamp()-interval '1 day';
 original jsonb:='[{"formattedAddress":"100 Synthetic St","status":"Active","price":100000}]';
 replacement jsonb:='[{"formattedAddress":"100 Synthetic St","status":"Active","price":90000}]';
 claim uuid; promoted timestamptz;
BEGIN
 IF NOT has_function_privilege('service_role','public.reserve_wholesale_listing_refresh(text,timestamptz,uuid,uuid)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.complete_wholesale_listing_refresh(uuid,jsonb)','EXECUTE')
 OR has_function_privilege('authenticated','public.reserve_wholesale_listing_refresh(text,timestamptz,uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.complete_wholesale_listing_refresh(uuid,jsonb)','EXECUTE')
 OR has_table_privilege('authenticated','public.wholesale_listing_refresh_claims','SELECT')
 OR has_table_privilege('service_role','public.wholesale_listing_refresh_claims','INSERT,UPDATE,DELETE')
 OR has_table_privilege('service_role','public.wholesale_listing_snapshot_archive','INSERT,UPDATE,DELETE')
 OR has_table_privilege('service_role','public.wholesale_rentcast_cache','UPDATE,DELETE,TRUNCATE')
 OR NOT has_table_privilege('service_role','public.wholesale_rentcast_cache','SELECT')
 OR NOT has_table_privilege('service_role','public.wholesale_rentcast_cache','INSERT')
 THEN RAISE EXCEPTION 'Unexpected refresh grants'; END IF;
 INSERT INTO public.wholesale_rentcast_cache(query,fetched,payload) VALUES(q,old_at,original),(recent,recent_at,'[]'),(sale,old_at,'[]'),(cap_query,old_at,'[]');
 INSERT INTO public.wholesale_live_search_allowances(user_id,remaining) VALUES(viewer,1);
 IF public.reserve_wholesale_listing_refresh(q,old_at,org,actor) IS NOT NULL THEN RAISE EXCEPTION 'Disabled requests allowed'; END IF;
 UPDATE public.wholesale_api_budget SET live_enabled=true WHERE id=1;
 IF public.reserve_wholesale_listing_refresh(q,old_at,org,viewer) IS NOT NULL
 OR public.reserve_wholesale_listing_refresh(q,old_at,org,other_owner) IS NOT NULL
 OR public.reserve_wholesale_listing_refresh(q,old_at+interval '1 minute',org,actor) IS NOT NULL
 OR public.reserve_wholesale_listing_refresh(recent,recent_at,org,actor) IS NOT NULL
 OR public.reserve_wholesale_listing_refresh(sale,old_at,org,actor) IS NOT NULL
 OR public.reserve_wholesale_listing_refresh('listings/sale?city=Invalid',old_at,org,actor) IS NOT NULL
 THEN RAISE EXCEPTION 'Wrong owner, version, query or freshness accepted'; END IF;
 UPDATE public.wholesale_live_search_allowances SET remaining=1 WHERE user_id=actor;
 IF public.reserve_wholesale_listing_refresh(q,old_at,org,actor) IS NOT NULL THEN RAISE EXCEPTION 'Limited owner allowance accepted'; END IF;
 UPDATE public.wholesale_live_search_allowances SET remaining=-1 WHERE user_id=actor;
 IF (SELECT used FROM public.wholesale_api_budget WHERE id=1)<>10 THEN RAISE EXCEPTION 'Rejected request charged cap'; END IF;
 claim:=public.reserve_wholesale_listing_refresh(q,old_at,org,actor);
 IF claim IS NULL OR (SELECT used FROM public.wholesale_api_budget WHERE id=1)<>11
 OR (SELECT remaining FROM public.wholesale_live_search_allowances WHERE user_id=viewer)<>1
 OR (SELECT remaining FROM public.wholesale_live_search_allowances WHERE user_id=actor)<>-1
 OR public.reserve_wholesale_listing_refresh(q,old_at,org,actor) IS NOT NULL
 THEN RAISE EXCEPTION 'Reservation not one-shot or changed personal allowance'; END IF;
 IF public.complete_wholesale_listing_refresh(claim,'{"error":"bad"}') IS NOT NULL
 OR public.complete_wholesale_listing_refresh(claim,'[{"error":"bad"}]') IS NOT NULL
 OR (SELECT payload FROM public.wholesale_rentcast_cache WHERE query=q) IS DISTINCT FROM original
 OR (SELECT used FROM public.wholesale_api_budget WHERE id=1)<>11
 THEN RAISE EXCEPTION 'Invalid response changed cache or refunded reservation'; END IF;
 promoted:=public.complete_wholesale_listing_refresh(claim,replacement);
 IF promoted IS NULL OR promoted<=old_at
 OR (SELECT payload FROM public.wholesale_rentcast_cache WHERE query=q) IS DISTINCT FROM replacement
 OR (SELECT fetched FROM public.wholesale_rentcast_cache WHERE query=q) IS DISTINCT FROM promoted
 OR (SELECT payload FROM public.wholesale_listing_snapshot_archive WHERE query=q AND fetched=old_at) IS DISTINCT FROM original
 OR (SELECT fetched FROM public.wholesale_rentcast_cache WHERE query=sale) IS DISTINCT FROM old_at
 OR public.complete_wholesale_listing_refresh(claim,'[]') IS NOT NULL
 OR public.reserve_wholesale_listing_refresh(q,promoted,org,actor) IS NOT NULL
 THEN RAISE EXCEPTION 'Archive, conditional promotion, cooldown or duplicate protection failed'; END IF;
 UPDATE public.wholesale_api_budget SET used=45 WHERE id=1;
 IF public.reserve_wholesale_listing_refresh(cap_query,old_at,org,actor) IS NOT NULL
 OR public.reserve_wholesale_query('listings/sale?city=CapFixture') IS NOT NULL THEN RAISE EXCEPTION 'Shared cap bypassed'; END IF;
END $$;
ROLLBACK;
