BEGIN;
-- The viewer-readable analysis and existing immutable email delivery ledger
-- must not store editable seller names, recipient addresses or message drafts.
CREATE TABLE IF NOT EXISTS public.seller_proposal_drafts (
  draft_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  property_id text NOT NULL REFERENCES public.wholesale_opportunities(property_id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  draft_data jsonb NOT NULL CHECK(jsonb_typeof(draft_data)='object' AND length(draft_data::text)<=12000),
  modeled_price_at_save numeric CHECK(modeled_price_at_save>0 AND modeled_price_at_save<=100000000),
  version integer NOT NULL DEFAULT 1 CHECK(version>=1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(organization_id,property_id) REFERENCES public.properties(organization_id,property_id) ON DELETE CASCADE,
  UNIQUE(organization_id,property_id,author_id),
  CHECK(draft_data - ARRAY['sender','recipient_name','recipient_email','price','timing','inspection','assignment','other','message']::text[] = '{}'::jsonb)
);
ALTER TABLE public.seller_proposal_drafts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS seller_proposal_draft_author_read ON public.seller_proposal_drafts;
CREATE POLICY seller_proposal_draft_author_read ON public.seller_proposal_drafts FOR SELECT TO authenticated
 USING(organization_id=public.request_organization_id() AND public.org_can_write(organization_id) AND author_id=auth.uid());
REVOKE ALL ON public.seller_proposal_drafts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.seller_proposal_drafts TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.seller_proposal_drafts TO service_role;

CREATE OR REPLACE FUNCTION public.mutate_seller_proposal_draft(
 p_organization_id uuid,p_actor_id uuid,p_property_id text,p_action text,p_expected_version integer,p_data jsonb,p_modeled_price numeric
) RETURNS SETOF public.seller_proposal_drafts LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM public.require_wholesale_writer(p_organization_id,p_actor_id);
 IF NOT EXISTS(SELECT 1 FROM public.wholesale_opportunities WHERE organization_id=p_organization_id AND property_id=p_property_id) THEN
  RAISE EXCEPTION 'Saved deal not found' USING ERRCODE='42501';
 END IF;
 IF p_action='save' AND p_expected_version=0 THEN
  RETURN QUERY INSERT INTO public.seller_proposal_drafts(organization_id,property_id,author_id,draft_data,modeled_price_at_save)
   VALUES(p_organization_id,p_property_id,p_actor_id,p_data,p_modeled_price) ON CONFLICT DO NOTHING RETURNING *;
 ELSIF p_action='save' AND p_expected_version>0 THEN
  RETURN QUERY UPDATE public.seller_proposal_drafts SET draft_data=p_data,modeled_price_at_save=p_modeled_price,version=version+1,updated_at=now()
   WHERE organization_id=p_organization_id AND property_id=p_property_id AND author_id=p_actor_id AND version=p_expected_version RETURNING *;
 ELSIF p_action='discard' AND p_expected_version>0 THEN
  RETURN QUERY DELETE FROM public.seller_proposal_drafts WHERE organization_id=p_organization_id AND property_id=p_property_id AND author_id=p_actor_id AND version=p_expected_version RETURNING *;
 ELSE RAISE EXCEPTION 'Invalid draft action' USING ERRCODE='22023';
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.mutate_seller_proposal_draft(uuid,uuid,text,text,integer,jsonb,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_seller_proposal_draft(uuid,uuid,text,text,integer,jsonb,numeric) TO service_role;
COMMIT;
