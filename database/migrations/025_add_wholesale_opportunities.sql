BEGIN;

-- Store wholesale provenance beside the CRM property. The organization-qualified
-- foreign key prevents a snapshot being attached to another tenant's property.
CREATE UNIQUE INDEX IF NOT EXISTS uq_properties_org_property
    ON public.properties (organization_id, property_id);

CREATE TABLE public.wholesale_opportunities (
    property_id text PRIMARY KEY,
    organization_id uuid NOT NULL,
    scanner_id uuid NOT NULL,
    provider_property_id text CHECK (length(provider_property_id) <= 300),
    property_identity text NOT NULL,
    original_listing jsonb NOT NULL CHECK (jsonb_typeof(original_listing) = 'object'),
    market_snapshot jsonb NOT NULL CHECK (jsonb_typeof(market_snapshot) = 'object'),
    original_underwriting jsonb NOT NULL CHECK (jsonb_typeof(original_underwriting) = 'object'),
    current_underwriting jsonb NOT NULL CHECK (jsonb_typeof(current_underwriting) = 'object'),
    checklist text[] NOT NULL DEFAULT '{}',
    version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
    imported_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    imported_by uuid NOT NULL,
    updated_by uuid NOT NULL,
    FOREIGN KEY (organization_id, property_id)
        REFERENCES public.properties (organization_id, property_id) ON DELETE CASCADE,
    UNIQUE (organization_id, scanner_id),
    UNIQUE (organization_id, property_identity)
);

CREATE UNIQUE INDEX uq_wholesale_org_provider ON public.wholesale_opportunities
    (organization_id, lower(provider_property_id)) WHERE provider_property_id IS NOT NULL;

ALTER TABLE public.wholesale_opportunities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wholesale_opportunities FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.wholesale_opportunities TO authenticated;
GRANT SELECT, INSERT ON public.wholesale_opportunities TO service_role;
GRANT UPDATE (current_underwriting, checklist, version, updated_at, updated_by)
    ON public.wholesale_opportunities TO service_role;

CREATE POLICY wholesale_opportunity_read ON public.wholesale_opportunities FOR SELECT TO authenticated
    USING (organization_id = public.request_organization_id() AND public.active_org_member(organization_id));

-- Writes enter through backend-only RPCs. The backend supplies the actor and
-- selected organization from its validated request context. Recheck and lock
-- membership in the write transaction so concurrent revocation is serialized.
CREATE FUNCTION public.require_wholesale_writer(p_organization_id uuid, p_actor_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.organization_members AS membership
    WHERE membership.organization_id = p_organization_id AND membership.user_id = p_actor_id
        AND membership.status = 'active' AND membership.role IN ('owner', 'admin', 'acquisitions_manager')
    FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Acquisition permission required' USING ERRCODE = '42501';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.require_wholesale_writer(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.require_wholesale_writer(uuid, uuid) TO service_role;

-- Preserve unit designators while normalizing punctuation, common street
-- suffixes and directions. Legacy CRM addresses may include a locality suffix.
CREATE FUNCTION public.wholesale_property_identity(p_address text, p_city text, p_state text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
    parts text[] := regexp_split_to_array(lower(trim(coalesce(p_address, ''))), '\s*,\s*');
    part_count integer := cardinality(parts);
    street text := parts[1];
    city text := nullif(trim(lower(p_city)), '');
    region text := nullif(trim(lower(p_state)), '');
BEGIN
    IF part_count >= 3 AND parts[part_count] ~ '^[a-z]{2}(\s|$)' THEN
        city := coalesce(city, parts[part_count - 1]);
        region := coalesce(region, left(parts[part_count], 2));
    END IF;
    IF part_count >= 2 AND parts[2] ~ '^(#|unit\s|apt\s|suite\s|ste\s)' THEN
        street := street || ' ' || parts[2];
    END IF;
    street := regexp_replace(replace(street, '#', ' unit '), '[^[:alnum:] ]+', ' ', 'g');
    street := regexp_replace(street, '\m(apartment|apt|suite|ste)\M', 'unit', 'g');
    street := regexp_replace(street, '\mstreet\M', 'st', 'g');
    street := regexp_replace(street, '\mavenue\M', 'ave', 'g');
    street := regexp_replace(street, '\mroad\M', 'rd', 'g');
    street := regexp_replace(street, '\mdrive\M', 'dr', 'g');
    street := regexp_replace(street, '\mboulevard\M', 'blvd', 'g');
    street := regexp_replace(street, '\mlane\M', 'ln', 'g');
    street := regexp_replace(street, '\mcourt\M', 'ct', 'g');
    street := regexp_replace(street, '\mplace\M', 'pl', 'g');
    street := regexp_replace(street, '\mnorth\M', 'n', 'g');
    street := regexp_replace(street, '\msouth\M', 's', 'g');
    street := regexp_replace(street, '\meast\M', 'e', 'g');
    street := regexp_replace(street, '\mwest\M', 'w', 'g');
    street := nullif(trim(regexp_replace(street, '\s+', ' ', 'g')), '');
    city := nullif(trim(regexp_replace(city, '[^[:alnum:]]+', ' ', 'g')), '');
    IF street IS NULL OR city IS NULL OR region IS NULL OR region !~ '^[a-z]{2}$' THEN
        RETURN NULL;
    END IF;
    RETURN region || ':' || city || ':' || street;
END;
$$;

CREATE INDEX idx_properties_wholesale_identity ON public.properties
    (organization_id, public.wholesale_property_identity(address, city, state));

CREATE FUNCTION public.save_wholesale_opportunity(
    p_organization_id uuid, p_actor_id uuid,
    p_scanner_id uuid, p_provider_id text, p_property jsonb, p_listing jsonb, p_market jsonb,
    p_original jsonb, p_current jsonb, p_checklist text[], p_note text
)
RETURNS TABLE (property_id text, created boolean, has_analysis boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    identity_key text := public.wholesale_property_identity(p_property->>'address', p_property->>'city', p_property->>'state');
    matched_id text;
    matched_scanner boolean;
BEGIN
    PERFORM public.require_wholesale_writer(p_organization_id, p_actor_id);
    IF identity_key IS NULL OR length(coalesce(p_provider_id, '')) > 300 OR
        length(coalesce(p_note, '')) > 4000 OR cardinality(p_checklist) > 9 THEN
        RAISE EXCEPTION 'Invalid wholesale opportunity' USING ERRCODE = '22023';
    END IF;

    -- Serialize competing scanner saves in one organization, including saves
    -- with different provider IDs for the same normalized physical address.
    PERFORM pg_advisory_xact_lock(hashtextextended('wholesale:' || p_organization_id::text, 0));
    SELECT w.property_id INTO matched_id FROM public.wholesale_opportunities AS w
    WHERE w.organization_id = p_organization_id AND (w.scanner_id = p_scanner_id OR w.property_identity = identity_key
        OR (p_provider_id IS NOT NULL AND lower(w.provider_property_id) = lower(p_provider_id)))
    ORDER BY (w.scanner_id = p_scanner_id) DESC, w.imported_at
    LIMIT 1;
    matched_scanner := matched_id IS NOT NULL;
    IF matched_id IS NULL THEN
        SELECT p.property_id INTO matched_id FROM public.properties AS p
        WHERE p.organization_id = p_organization_id AND public.wholesale_property_identity(p.address, p.city, p.state) = identity_key
        ORDER BY p.created_at, p.property_id LIMIT 1;
    END IF;
    IF matched_id IS NOT NULL THEN
        RETURN QUERY SELECT matched_id, false, matched_scanner;
        RETURN;
    END IF;

    matched_id := 'PROP-WH-' || gen_random_uuid()::text;
    INSERT INTO public.properties (property_id, organization_id, address, city, county, state, zip_code,
        property_type, square_feet, bedrooms, bathrooms, year_built, latitude, longitude, asking_price,
        listing_url, listing_source, workflow_stage)
    VALUES (matched_id, p_organization_id, p_property->>'address', p_property->>'city', p_property->>'county',
        p_property->>'state', p_property->>'zip_code', p_property->>'property_type',
        (p_property->>'square_feet')::integer, (p_property->>'bedrooms')::integer,
        (p_property->>'bathrooms')::numeric, (p_property->>'year_built')::integer,
        (p_property->>'latitude')::numeric, (p_property->>'longitude')::numeric, (p_property->>'asking_price')::numeric,
        p_property->>'listing_url', 'RentCast wholesale scanner', 'NEW_LEAD');

    INSERT INTO public.wholesale_opportunities (property_id, organization_id, scanner_id, provider_property_id,
        property_identity, original_listing, market_snapshot, original_underwriting, current_underwriting,
        checklist, imported_by, updated_by)
    VALUES (matched_id, p_organization_id, p_scanner_id, p_provider_id, identity_key, p_listing, p_market, p_original, p_current,
        coalesce(p_checklist, '{}'), p_actor_id, p_actor_id);

    IF nullif(trim(p_note), '') IS NOT NULL THEN
        INSERT INTO public.property_notes (property_id, organization_id, note_type, body)
        VALUES (matched_id, p_organization_id, 'general', trim(p_note));
    END IF;
    INSERT INTO public.property_activity (property_id, organization_id, activity_type, entity_type, entity_id, title)
    VALUES (matched_id, p_organization_id, 'wholesale_opportunity_saved', 'property', matched_id, 'Saved from wholesale scanner');

    RETURN QUERY SELECT matched_id, true, true;
END;
$$;

REVOKE ALL ON FUNCTION public.save_wholesale_opportunity(uuid, uuid, uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb, text[], text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_wholesale_opportunity(uuid, uuid, uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb, text[], text)
    TO service_role;

CREATE FUNCTION public.update_wholesale_underwriting(
    p_organization_id uuid, p_actor_id uuid, p_property_id text, p_expected_version integer,
    p_current jsonb, p_checklist text[]
)
RETURNS SETOF public.wholesale_opportunities
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    PERFORM public.require_wholesale_writer(p_organization_id, p_actor_id);
    IF p_expected_version IS NULL OR p_expected_version NOT BETWEEN 1 AND 2147483646
        OR cardinality(p_checklist) > 9 THEN
        RAISE EXCEPTION 'Invalid underwriting revision' USING ERRCODE = '22023';
    END IF;
    RETURN QUERY
        UPDATE public.wholesale_opportunities AS opportunity
        SET current_underwriting = p_current, checklist = coalesce(p_checklist, '{}'),
            version = opportunity.version + 1, updated_at = statement_timestamp(), updated_by = p_actor_id
        WHERE opportunity.organization_id = p_organization_id AND opportunity.property_id = p_property_id
            AND opportunity.version = p_expected_version
        RETURNING opportunity.*;
END;
$$;

REVOKE ALL ON FUNCTION public.update_wholesale_underwriting(uuid, uuid, text, integer, jsonb, text[])
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_wholesale_underwriting(uuid, uuid, text, integer, jsonb, text[])
    TO service_role;

ALTER TABLE public.properties DROP CONSTRAINT properties_workflow_stage_check;
ALTER TABLE public.properties ADD CONSTRAINT properties_workflow_stage_check CHECK (workflow_stage IN (
    'NEW_LEAD', 'RESEARCH', 'QUALIFIED', 'CONTACT_PENDING', 'CONTACTED', 'READY_TO_OFFER', 'OFFER_SENT',
    'NEGOTIATING', 'UNDER_CONTRACT', 'MARKETING', 'SOLD', 'REJECTED', 'ARCHIVED'
));

COMMIT;
