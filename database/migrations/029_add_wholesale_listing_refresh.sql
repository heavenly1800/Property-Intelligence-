-- Additive versioned reservations and immutable prior listing pages.
BEGIN;
CREATE TABLE IF NOT EXISTS public.wholesale_listing_refresh_claims (
    claim_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
    query text NOT NULL, previous_fetched timestamptz NOT NULL,
    organization_id uuid NOT NULL, actor_user_id uuid NOT NULL,
    reservation_number integer NOT NULL UNIQUE CHECK (reservation_number BETWEEN 1 AND 45),
    reserved_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(), completed_at timestamptz,
    UNIQUE (query, previous_fetched)
);
CREATE TABLE IF NOT EXISTS public.wholesale_listing_snapshot_archive (
    query text NOT NULL, fetched timestamptz NOT NULL,
    payload jsonb NOT NULL CHECK (pg_catalog.jsonb_typeof(payload) = 'array'),
    refresh_claim_id uuid NOT NULL UNIQUE REFERENCES public.wholesale_listing_refresh_claims(claim_id),
    PRIMARY KEY (query, fetched)
);
ALTER TABLE public.wholesale_listing_refresh_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_listing_snapshot_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wholesale_listing_refresh_claims, public.wholesale_listing_snapshot_archive FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.wholesale_listing_refresh_claims TO service_role;
-- First-time fetch still uses INSERT + SELECT; replacement only through RPC.
REVOKE UPDATE,DELETE,TRUNCATE ON public.wholesale_rentcast_cache FROM service_role;

CREATE OR REPLACE FUNCTION public.reserve_wholesale_listing_refresh(
    p_query text,p_previous_fetched timestamptz,p_organization_id uuid,p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_used integer; v_enabled boolean; v_fetched timestamptz; v_claim uuid;
BEGIN
    IF p_query IS NULL OR pg_catalog.length(p_query)>2048
       OR p_query !~ '^listings/sale[?]city=[^&]+&limit=500&propertyType=(Single[+]Family|Condo|Townhouse|Manufactured|Multi-Family|Apartment|Land)&state=[A-Z]{2}&status=Active$'
       OR p_previous_fetched IS NULL OR p_organization_id IS NULL OR p_actor_user_id IS NULL
    THEN RETURN NULL; END IF;
    -- Serialize with the existing initial-search reservation.
    SELECT used,live_enabled INTO v_used,v_enabled FROM public.wholesale_api_budget WHERE id=1 FOR UPDATE;
    IF NOT FOUND OR v_enabled IS DISTINCT FROM true OR v_used>=45 THEN RETURN NULL; END IF;
    PERFORM 1 FROM public.organization_members WHERE organization_id=p_organization_id AND user_id=p_actor_user_id
        AND role='owner' AND status='active' FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    PERFORM 1 FROM public.wholesale_live_search_allowances WHERE user_id=p_actor_user_id AND remaining=-1 FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT fetched INTO v_fetched FROM public.wholesale_rentcast_cache WHERE query=p_query FOR UPDATE;
    IF NOT FOUND OR v_fetched IS DISTINCT FROM p_previous_fetched
       OR v_fetched>pg_catalog.clock_timestamp()-interval '7 days' THEN RETURN NULL; END IF;
    IF EXISTS (SELECT 1 FROM public.wholesale_listing_refresh_claims WHERE query=p_query AND previous_fetched=p_previous_fetched)
    THEN RETURN NULL; END IF;
    UPDATE public.wholesale_api_budget SET used=used+1 WHERE id=1 RETURNING used INTO v_used;
    INSERT INTO public.wholesale_listing_refresh_claims(query,previous_fetched,organization_id,actor_user_id,reservation_number)
      VALUES(p_query,p_previous_fetched,p_organization_id,p_actor_user_id,v_used) RETURNING claim_id INTO v_claim;
    RETURN v_claim;
END $$;

CREATE OR REPLACE FUNCTION public.complete_wholesale_listing_refresh(p_claim_id uuid,p_payload jsonb)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_claim public.wholesale_listing_refresh_claims%ROWTYPE; v_old public.wholesale_rentcast_cache%ROWTYPE; v_completed timestamptz;
BEGIN
    IF p_payload IS NULL OR pg_catalog.jsonb_typeof(p_payload) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
    IF pg_catalog.jsonb_array_length(p_payload)>500 THEN RETURN NULL; END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_payload) AS records(value)
       WHERE pg_catalog.jsonb_typeof(value) IS DISTINCT FROM 'object'
          OR pg_catalog.jsonb_typeof(value->'formattedAddress') IS DISTINCT FROM 'string'
          OR pg_catalog.length(pg_catalog.btrim(value->>'formattedAddress')) NOT BETWEEN 1 AND 300
          OR pg_catalog.jsonb_typeof(value->'status') IS DISTINCT FROM 'string'
          OR pg_catalog.length(pg_catalog.btrim(value->>'status')) NOT BETWEEN 1 AND 80)
    THEN RETURN NULL; END IF;
    SELECT * INTO v_claim FROM public.wholesale_listing_refresh_claims WHERE claim_id=p_claim_id FOR UPDATE;
    IF NOT FOUND OR v_claim.completed_at IS NOT NULL THEN RETURN NULL; END IF;
    SELECT * INTO v_old FROM public.wholesale_rentcast_cache WHERE query=v_claim.query FOR UPDATE;
    IF NOT FOUND OR v_old.fetched IS DISTINCT FROM v_claim.previous_fetched THEN RETURN NULL; END IF;
    -- Atomic archive + promotion; failures cannot refund earlier reservation.
    v_completed:=pg_catalog.clock_timestamp();
    INSERT INTO public.wholesale_listing_snapshot_archive(query,fetched,payload,refresh_claim_id)
      VALUES(v_old.query,v_old.fetched,v_old.payload,p_claim_id);
    UPDATE public.wholesale_rentcast_cache SET fetched=v_completed,payload=p_payload
      WHERE query=v_old.query AND fetched=v_claim.previous_fetched;
    UPDATE public.wholesale_listing_refresh_claims SET completed_at=v_completed WHERE claim_id=p_claim_id;
    RETURN v_completed;
END $$;
REVOKE ALL ON FUNCTION public.reserve_wholesale_listing_refresh(text,timestamptz,uuid,uuid),
 public.complete_wholesale_listing_refresh(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_wholesale_listing_refresh(text,timestamptz,uuid,uuid),
 public.complete_wholesale_listing_refresh(uuid,jsonb) TO service_role;
COMMIT;
