BEGIN;
-- Private directory references must not enter wholesale_opportunities JSON,
-- whose SELECT policy includes viewers. Separate manager-only records.
CREATE UNIQUE INDEX IF NOT EXISTS uq_buyer_preferences_org_buyer ON public.buyer_preferences(organization_id,buyer_id);
CREATE TABLE IF NOT EXISTS public.deal_investor_shortlist (
  candidate_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  property_id text NOT NULL REFERENCES public.wholesale_opportunities(property_id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK(source_kind IN ('private_directory','cached_sale_records')),
  buyer_id uuid,
  business_name text CHECK(length(business_name) BETWEEN 1 AND 150),
  source_at timestamptz,
  reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
  modeled_buyer_price numeric NOT NULL CHECK(modeled_buyer_price > 0 AND modeled_buyer_price <= 1000000000),
  strategy text CHECK(length(strategy)<=40),
  stage text NOT NULL DEFAULT 'research' CHECK(stage IN ('research','record_verified','criteria_confirmed')),
  verification_reference text NOT NULL DEFAULT '' CHECK(length(verification_reference)<=250),
  verification_note text NOT NULL DEFAULT '' CHECK(length(verification_note)<=300),
  version integer NOT NULL DEFAULT 1 CHECK(version>=1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(organization_id,property_id) REFERENCES public.properties(organization_id,property_id) ON DELETE CASCADE,
  FOREIGN KEY(organization_id,buyer_id) REFERENCES public.buyer_preferences(organization_id,buyer_id) ON DELETE CASCADE,
  CHECK((source_kind='private_directory' AND buyer_id IS NOT NULL AND business_name IS NULL) OR
        (source_kind='cached_sale_records' AND buyer_id IS NULL AND business_name IS NOT NULL)),
  CHECK(stage='research' OR (length(trim(verification_reference))>0 AND length(trim(verification_note))>0))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_deal_private_buyer ON public.deal_investor_shortlist(organization_id,property_id,buyer_id) WHERE buyer_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_deal_business_buyer ON public.deal_investor_shortlist(organization_id,property_id,lower(business_name)) WHERE business_name IS NOT NULL;
ALTER TABLE public.deal_investor_shortlist ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shortlist_manager_read ON public.deal_investor_shortlist;
CREATE POLICY shortlist_manager_read ON public.deal_investor_shortlist FOR SELECT TO authenticated
  USING (organization_id=public.request_organization_id() AND public.org_can_write(organization_id));
REVOKE ALL ON public.deal_investor_shortlist FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.deal_investor_shortlist TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.deal_investor_shortlist TO service_role;

CREATE OR REPLACE FUNCTION public.mutate_deal_investor_shortlist(
 p_organization_id uuid,p_actor_id uuid,p_property_id text,p_action text,p_candidate_id uuid,p_expected_version integer,p_values jsonb
) RETURNS SETOF public.deal_investor_shortlist LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM public.require_wholesale_writer(p_organization_id,p_actor_id);
 IF NOT EXISTS(SELECT 1 FROM public.wholesale_opportunities WHERE organization_id=p_organization_id AND property_id=p_property_id) THEN
   RAISE EXCEPTION 'Saved deal not found' USING ERRCODE='42501';
 END IF;
 IF p_action='add' THEN
  -- Lock the deal row to enforce the per-deal cap for simultaneous inserts.
  PERFORM 1 FROM public.wholesale_opportunities WHERE organization_id=p_organization_id AND property_id=p_property_id FOR UPDATE;
  IF (SELECT count(*) FROM public.deal_investor_shortlist WHERE organization_id=p_organization_id AND property_id=p_property_id)>=30 THEN
    RAISE EXCEPTION 'Shortlist limit reached' USING ERRCODE='23514';
  END IF;
  RETURN QUERY INSERT INTO public.deal_investor_shortlist(organization_id,property_id,source_kind,buyer_id,business_name,source_at,reason,modeled_buyer_price,strategy)
    VALUES(p_organization_id,p_property_id,p_values->>'source_kind',(p_values->>'buyer_id')::uuid,p_values->>'business_name',(p_values->>'source_at')::timestamptz,
     p_values->>'reason',(p_values->>'modeled_buyer_price')::numeric,p_values->>'strategy')
    ON CONFLICT DO NOTHING RETURNING *;
 ELSIF p_action='update' THEN
  RETURN QUERY UPDATE public.deal_investor_shortlist SET stage=p_values->>'stage',verification_reference=p_values->>'verification_reference',
    verification_note=p_values->>'verification_note',version=version+1,updated_at=now()
    WHERE organization_id=p_organization_id AND property_id=p_property_id AND candidate_id=p_candidate_id AND version=p_expected_version RETURNING *;
 ELSIF p_action='delete' THEN
  RETURN QUERY DELETE FROM public.deal_investor_shortlist WHERE organization_id=p_organization_id AND property_id=p_property_id AND candidate_id=p_candidate_id AND version=p_expected_version RETURNING *;
 ELSE RAISE EXCEPTION 'Invalid shortlist action' USING ERRCODE='22023';
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.mutate_deal_investor_shortlist(uuid,uuid,text,text,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_deal_investor_shortlist(uuid,uuid,text,text,uuid,integer,jsonb) TO service_role;
COMMIT;
