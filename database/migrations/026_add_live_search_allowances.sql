BEGIN;

-- Owner accounts already active at migration retain the existing global budget.
-- New accounts require an explicit, service-administered allowance irrespective
-- of whether they later bootstrap another organization.
CREATE TABLE IF NOT EXISTS public.wholesale_live_search_allowances (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    remaining integer NOT NULL DEFAULT 0 CHECK (remaining IN (-1, 0, 1)),
    consumed_at timestamptz
);
ALTER TABLE public.wholesale_live_search_allowances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wholesale_live_search_allowances FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE ON public.wholesale_live_search_allowances TO service_role;
INSERT INTO public.wholesale_live_search_allowances (user_id, remaining)
SELECT DISTINCT user_id, -1 FROM public.organization_members
WHERE role = 'owner' AND status = 'active' AND user_id IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

COMMENT ON COLUMN public.wholesale_live_search_allowances.remaining IS
    '-1 = global-budget-only owner access; 1 = one authorized live market scan; 0 = spent. No row = no live scans.';
COMMIT;
