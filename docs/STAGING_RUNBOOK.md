# Render and Vercel staging runbook

Run these steps only after approval for the staging release. The intended environment is the existing Render staging API, Vercel staging frontend, and an isolated staging Supabase project.

## Release gate

1. Verify the approved candidate commit on its release branch. Record the current staging Git SHA and the previous healthy Render and Vercel deployment IDs and URLs. Use the approved pull request into `staging` and record its resulting SHA as `BUILD_ID`.
2. Keep automatic deployments and automatic PR previews disabled in Render. The Blueprint sets manual deployment. Confirm the dashboard settings before updating `staging`. Keep Vercel manual-only as described below.
3. Require green staging CI on the release candidate. It runs the backend suite on Python 3.13, frontend regressions and build on Node 22, and migration checks on disposable PostgreSQL. Before rollout, confirm the staging PostgreSQL version and Supabase role grants are compatible with the rehearsal. [Render automatic deploy settings](https://render.com/docs/deploys#configuring-auto-deploys)
4. Confirm the staging Supabase connection belongs to the intended project. Before any DDL, pause staging writes and take a backup or snapshot with an approved restore path. Cover Auth and CRM data, the RentCast cache, claims, and reservations. Record the recovery point and verify restore readiness before proceeding.

## Vercel manual-only setup

- The existing `property-intelligence` project uses `apps/web` as its Root Directory. Its `vercel.json` sets `git.deploymentEnabled` to `false` for all branches. Keep this policy in new release commits. [Vercel Git configuration](https://vercel.com/docs/project-configuration/git-configuration#turning-off-all-automatic-deployments)
- Before the one-time cutover, confirm the existing `property-intelligence` project, its owning Hobby team, the Ready staging Preview ID and unique URL, and the deployment currently serving the staging alias. Verify that the team can retain or explicitly repoint the exact staging alias without Git, including back to that previous Preview. Vercel distinguishes generated Git branch URLs from domains configured on a project. The CLI branch metadata examples alone do not establish that a generated URL survives disconnection. If alias ownership, reassignment or rollback is unconfirmed, leave Git connected and preserve the project settings. [Generated Vercel URLs](https://vercel.com/docs/deployments/generated-urls) · [Vercel CLI aliases](https://vercel.com/docs/cli/alias)
- Once the alias and rollback prerequisites are confirmed, keep **Ignored Build Step → Don’t build anything** in place and disconnect the repository in **Settings → Git → Connected Git Repository**. If already disconnected, leave it disconnected. This blocks Git-triggered deployments from older refs that lack the new config. Keep the existing project, Hobby plan, Preview variables, domains, access restrictions, and Production Branch setting. [Vercel Git settings](https://vercel.com/docs/project-configuration/git-settings#disconnect-your-git-repository)
- Check the existing Hobby allowance before a deployment. Git build cancellation can still consume deployment quota, so use the disconnected project for the permanent workflow. Leave the Ignored Build Step setting in place for each release. [Vercel project settings](https://vercel.com/docs/project-configuration/project-settings#ignored-build-step)

### Deploy an approved Preview

1. After the backend passes verification, use a clean checkout pinned to the approved staging SHA. Use Node 22.12 or later on the Node 22 line. Keep `.vercel/` in the checkout’s local Git exclude list. From the repository root, link the existing Hobby team and project with `vercel link --project property-intelligence`. Confirm the linked project and its `apps/web` Root Directory before uploading. Do not create a project.
2. Pull the existing staging-specific Preview settings, build locally, and upload the prebuilt output. Run each command only after the previous one succeeds. Keep the downloaded `.vercel` configuration and environment files local. Use the approved SHA for `$releaseSha` in PowerShell. [Vercel CLI deployment and Git metadata](https://vercel.com/docs/cli/deploy#associate-a-cli-deployment-with-a-git-branch)

   ```powershell
   $releaseSha = '<approved staging SHA>'
   if ((git rev-parse HEAD) -ne $releaseSha -or (git status --porcelain)) {
       throw 'Use a clean checkout of the approved staging SHA.'
   }
   vercel pull --environment=preview --git-branch=staging
   if ($LASTEXITCODE -ne 0) { throw 'Could not fetch staging Preview settings.' }
   vercel build
   if ($LASTEXITCODE -ne 0) { throw 'Preview build failed.' }
   vercel deploy --prebuilt --environment=preview --meta githubDeployment=1 --meta githubCommitRef=staging --meta "githubCommitSha=$releaseSha"
   ```

3. Confirm the new deployment is **Ready**, targets **Preview**, and records the approved SHA and `staging` branch. Check that the existing staging alias serves it. If it did not move and the exact alias was confirmed as assignable, use `vercel alias set <new-preview-unique-url> property-intelligence-git-staging-heavenly1800.vercel.app` in the verified team scope. If assignment fails, stop and preserve the previous Preview. Record the new ID and URL alongside the rollback reference. Avoid `--prod`, production aliases, and promotion.

For a project still connected during an approved transition, Vercel also documents **Deployments → Create Deployment** by exact SHA, using the `staging` branch configuration. If the project’s ignore setting cancels it, use the prebuilt path instead of changing the project-wide setting. For a canceled deployment already recorded for the approved Preview SHA, the dashboard also supports **Redeploy** with **Use project’s Ignore Build Step** unchecked for that redeploy only. [Manual Git deployment](https://vercel.com/docs/git#creating-a-deployment-from-a-git-reference) · [Redeploy override](https://vercel.com/docs/project-configuration/project-settings#ignore-build-step-on-redeploy)

## Database

1. Verify migrations `001`–`024` are present in order. On staging, apply only the approved pending migration [025](../database/migrations/025_add_wholesale_opportunities.sql). Use the migration runner with stop-on-error behavior. If 025 already exists, compare the installed schema and function signatures with the candidate before proceeding. A different installed version needs an explicitly reviewed reconciliation.
2. Before applying 025, record the row counts for `properties`, `property_notes`, and `property_activity`, plus the centralized budget row and claim count. Confirm it is safe to leave the live switch off for acceptance and preserve the existing `used` value. Run the migration in a quiet write window because it builds indexes on `properties` and replaces its stage constraint.
3. Run the [read-only release queries](../database/verify_wholesale_staging.sql) with the authorized staging connection. Record the following results.

   - CRM counts match the baseline and the new wholesale snapshot table starts empty.
   - RLS is enabled, the foreign key and stage check are validated, authenticated members have read access only, and anonymous users have zero access.
   - The two wholesale write RPCs and the membership helper are security invokers and executable only by the backend role. The three functions appear exactly once each. `reserve_wholesale_query` remains service-role-only and retains its existing security-definer status.
   - The service role has the listed CRM write and membership-lock privileges. The budget counter and claim count match their baselines, remaining attempts equal `45 - used`, and live access is disabled.
   - Both listing and sales cache pages exist for the approved acceptance market. A cache miss withholds the smoke test until a suitable cached market is available. A provider request is outside this checklist.

Run the destructive parts of [the SQL fixture](../database/tests/025_wholesale_opportunities.sql) and [the concurrency check](../database/tests/025_concurrency.py) only in the disposable CI or local database. The fixture seeds a pre-migration property, note and budget row and verifies the schema preserves them. It also checks a mid-save failure and membership boundaries.

## Backend, then frontend

1. Deploy the staging Render API from the approved release SHA once the database checks pass. Keep the Docker runtime on Python 3.13. Use `APP_ENV=staging`, the recorded `BUILD_ID`, `PI_CLOUD_WHOLESALE_SCANNER=1`, `AI_ANALYSIS_ENABLED=false`, `COMMUNICATIONS_ENABLED=false`, `ALLOW_CONSOLE_DELIVERY=false`, and `DOCS_ENABLED=false`. Leave RentCast credentials unset for a cache-only release. The free staging Blueprint uses the web service only.
2. Set the real Render API hostname in `TRUSTED_HOSTS` and the exact HTTPS Vercel staging origin in `FRONTEND_ORIGINS`. Use staging `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` in the backend's secret store. Render supplies `PORT`.
3. Verify API health. `/health/live` and `/health/ready` return 200, readiness includes `wholesale_crm: true`, and `/health/version` reports staging and the expected build. Check `/docs` returns 404. Readiness checks that schema is visible. The release queries and smoke test check its grants and behavior.
4. Manually deploy the same release SHA to the existing Vercel Preview using the procedure above. Preserve `apps/web` as Root Directory, Vite, Node 22, `npm ci`, `npm run build`, and `dist` output. Keep the existing Preview `VITE_API_URL` pointed at the staged API and keep its staging Supabase URL and public anon key. Backend service credentials belong only in Render.
5. Confirm the exact frontend origin and its `/update-password` and `/invitations/accept` URLs are allowed in staging Supabase Auth. Check a SPA deep link and the CORS preflight with the real staging origin. After deploying both services, the existing `scripts/verify-staging.ps1` or `scripts/verify-staging.sh` can verify unauthenticated endpoints.

## Cache-only acceptance

1. Use synthetic users in two staging organizations with an approved cached market. Confirm an unauthenticated wholesale request returns 401. Sign in as an acquisitions manager, open `/wholesale-scanner`, and leave live discovery unchecked. Check that the budget and cached dates display.
2. Search the cached market, sort and filter, open a property, and edit valuation and underwriting. Return to the results and reopen the analysis. Confirm the draft and filters survive. The scan response must report `requests_made: 0`.
3. Save a synthetic opportunity, reopen it, edit underwriting, and verify the original snapshot remains fixed. Confirm the saved revision increments once, a stale edit returns 409, and saving the same property again opens the existing record. Confirm the activity and note appear only once. If exercising a stage change, use the rollback-compatible `RESEARCH` value for the smoke record.
4. Confirm an organization viewer can read its team's saved opportunity and receives 403 on edits. Confirm a user from another organization receives 404 for that saved property. Recheck provider reservations and claims against the baseline.

## Rollback

1. Pause staged writes. Repoint only the staging alias with `vercel alias set <previous-ready-preview-unique-url> property-intelligence-git-staging-heavenly1800.vercel.app` in the verified team scope. Confirm the alias serves the previously recorded Preview ID. Use the verified Preview alias procedure and leave production untouched. Roll back Render to its previous healthy deployment only when the release also changed the API and rollback is approved. Verify build metadata, auth, CRM access and cache-only behavior.
2. Retain migration 025 and any saved opportunities during an application rollback. Older CRM screens may lack labels for the new stage values. Review any affected records before reopening staging writes.
3. If the migration failed, check whether the transaction rolled back and ensure the release gate still blocks deployment. If database remediation is required, preserve the current state and use an explicitly approved forward fix or verified restore. Preserve the latest reservation and claim state and keep live access off through recovery.
