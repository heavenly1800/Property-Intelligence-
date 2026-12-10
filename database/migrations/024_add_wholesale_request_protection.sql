BEGIN;

CREATE TABLE IF NOT EXISTS public.wholesale_request_claims (
    query text PRIMARY KEY,
    reserved_at timestamptz NOT NULL DEFAULT now(),
    reservation_number integer NOT NULL
        CHECK (reservation_number BETWEEN 1 AND 45)
);

ALTER TABLE public.wholesale_request_claims
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.wholesale_request_claims
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION
public.reserve_wholesale_query(p_query text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_used integer;
    v_enabled boolean;
BEGIN
    SELECT used, live_enabled
    INTO v_used, v_enabled
    FROM public.wholesale_api_budget
    WHERE id = 1
    FOR UPDATE;

    IF NOT FOUND OR NOT v_enabled OR v_used >= 45 THEN
        RETURN NULL;
    END IF;

    IF p_query IS NULL
       OR length(p_query) > 2048
       OR NOT (
           p_query LIKE 'listings/sale?%'
           OR p_query LIKE 'properties?%'
       ) THEN
        RETURN NULL;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.wholesale_rentcast_cache
        WHERE query = p_query
    ) OR EXISTS (
        SELECT 1
        FROM public.wholesale_request_claims
        WHERE query = p_query
    ) THEN
        RETURN NULL;
    END IF;

    UPDATE public.wholesale_api_budget
    SET used = used + 1
    WHERE id = 1
    RETURNING used INTO v_used;

    INSERT INTO public.wholesale_request_claims (
        query,
        reservation_number
    )
    VALUES (p_query, v_used);

    RETURN v_used;
END;
$$;

REVOKE ALL ON FUNCTION
public.reserve_wholesale_query(text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
public.reserve_wholesale_query(text)
TO service_role;

REVOKE EXECUTE ON FUNCTION
public.reserve_wholesale_rentcast_request()
FROM PUBLIC, anon, authenticated, service_role;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
ON public.wholesale_api_budget
FROM service_role;

COMMIT;
