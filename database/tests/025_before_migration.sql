-- Synthetic existing records for the migration regression on a disposable database.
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
INSERT INTO public.properties (property_id, organization_id, address, city, state, owner_name, asking_price, workflow_stage)
VALUES ('WHOLESALE-MANUAL-FIXTURE', '47000000-0000-0000-0000-000000000001',
        '25 North Main Street, Apt 2, Toledo, OH 43601', 'Toledo', 'OH', 'Existing manual owner', 90000, 'NEGOTIATING');
INSERT INTO public.property_notes (property_id, organization_id, note_type, body)
VALUES ('WHOLESALE-MANUAL-FIXTURE', '47000000-0000-0000-0000-000000000001', 'general', 'Pre-migration note');
INSERT INTO public.wholesale_api_budget (id, used, live_enabled) VALUES (1, 10, false);
INSERT INTO public.wholesale_rentcast_cache (query, fetched, payload)
VALUES ('listings/sale?city=WholesaleFixture', '2026-12-01 00:00:00+00', '[]');
COMMIT;
