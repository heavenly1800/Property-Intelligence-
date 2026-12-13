# Render and Vercel staging runbook

Run these steps only after approval for the staging release. The intended environment is the existing Render staging API, Vercel staging frontend, and an isolated staging Supabase project.

## Release gate

An approved pull request merged to the protected `staging` branch authorizes an application release once the integrated SHA passes Staging CI. Keep direct and force pushes blocked, require the three PR checks, and restrict release configuration and workflow changes to reviewed PRs. Do not include a CI skip directive in the staging merge message. CI tests run again on the actual staging push. The release job starts only after Python 3.13 backend tests, Node 22 frontend checks and build, and disposable PostgreSQL integration all succeed. Database migrations still require separate approval and are outside the release job. Ship schema-dependent changes only after their approved database work is complete.

Keep the Render service linked to `staging` with native automatic deploys and PR previews off. Render's **After CI Checks Pass** recognizes successful, neutral, and skipped checks. The Actions release job requires success from each named job and submits the exact SHA to Render. Keep Vercel connected to GitHub with `git.deploymentEnabled: false` and **Ignored Build Step → Don't build anything**. Native Vercel Git deployment cannot gate on Render health. [Render deployment controls](https://render.com/docs/deploys#configuring-auto-deploys) · [Vercel Git configuration](https://vercel.com/docs/project-configuration/git-configuration)

## One-time activation

1. Confirm the existing free Render service, Hobby Vercel team and project, included allowances, and current rollback deployment IDs. Keep the existing Vercel Preview protection, `main` production branch, `apps/web` root, and staging Preview variables. Verify the existing staging alias belongs to this project and that its previous Preview can be restored without production promotion. Leave provider accounts and billing settings as configured. Pause release automation if included capacity is exhausted or the plan changes.
2. In GitHub, configure an environment named `staging-release` restricted to the `staging` branch. Store the dedicated Render key (service read and deployment read/write permissions) as `RENDER_API_KEY` and the Vercel token scoped to the existing Hobby team as `VERCEL_TOKEN`. Store `RENDER_SERVICE_ID`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` as environment variables. Keep GitHub's repository variable `STAGING_AUTOMATION_ENABLED` unset or false until the controlled activation is approved. Preserve secret masking and keep debug tracing off.
3. Approve one staging release to validate the credential scope, runtime SHA, staging Preview variables, existing alias assignment, and Preview rollback. Set the repository variable `STAGING_AUTOMATION_ENABLED` to `true` once for that release. If the alias fails to move or rollback cannot be established, disable the variable and use the manual recovery procedure. Generated Git branch alias behavior must be confirmed on the actual project. Git remains connected throughout.

## Automated application rollout

1. The serialized release job verifies the current staging ref and checks the existing projects. It records the rollback deployment IDs, requests one exact Render SHA, and waits for the requested deployment to become Live. It checks the public health, Supabase and wholesale CRM readiness, SHA and staging CORS before continuing. Render supplies `RENDER_GIT_BRANCH` and `RENDER_GIT_COMMIT` to the app, including on Docker. Remove the stale dashboard `BUILD_ID` once a metadata-based build has been verified. Non-Render deployments can still use `BUILD_ID`. [Render runtime metadata](https://render.com/docs/environment-variables) · [Render exact commit deploy API](https://api-docs.render.com/reference/create-deploy)
2. The Vercel job pulls `staging` Preview variables and builds on Node 22. It checks the current staging ref and backend again before uploading a prebuilt Preview with staging branch metadata and the exact SHA. The job verifies Ready status, project, branch, SHA, and the existing `property-intelligence-git-staging-heavenly1800.vercel.app` alias. An alias mismatch fails the release and leaves alias changes to the operator. [Vercel branch-aware prebuilt deployments](https://vercel.com/docs/cli/deploy#associate-a-cli-deployment-with-a-git-branch)
3. Check a SPA deep link and sign-in at the existing Preview. Its API origin and Supabase Auth redirects must remain the existing staging settings. See cache-only acceptance below. A release performs no database migration or provider scan.

## Manual recovery

Disable `STAGING_AUTOMATION_ENABLED` before manual intervention and inspect in-flight Actions runs. Deploy only the approved SHA to Render if recovery requires a deployment. Verify readiness and exact source SHA before creating or redeploying the matching Vercel Preview. A canceled Preview for that exact SHA can be redeployed once with **Use project's Ignore Build Step** unchecked while leaving the project-wide setting in place. Record the deployment IDs and verify the staging alias before reopening access. [Manual Git Preview deployment](https://vercel.com/docs/git#creating-a-deployment-from-a-git-reference) · [Redeploy override](https://vercel.com/docs/project-configuration/project-settings#ignore-build-step-on-redeploy)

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

## Cache-only acceptance

1. Use synthetic users in two staging organizations with an approved cached market. Confirm an unauthenticated wholesale request returns 401. Sign in as an acquisitions manager, open `/wholesale-scanner`, and leave live discovery unchecked. Check that the budget and cached dates display.
2. Search the cached market, sort and filter, open a property, and edit valuation and underwriting. Return to the results and reopen the analysis. Confirm the draft and filters survive. The scan response must report `requests_made: 0`.
3. Save a synthetic opportunity, reopen it, edit underwriting, and verify the original snapshot remains fixed. Confirm the saved revision increments once, a stale edit returns 409, and saving the same property again opens the existing record. Confirm the activity and note appear only once. If exercising a stage change, use the rollback-compatible `RESEARCH` value for the smoke record.
4. Confirm an organization viewer can read its team's saved opportunity and receives 403 on edits. Confirm a user from another organization receives 404 for that saved property. Recheck provider reservations and claims against the baseline.

## Rollback

1. Pause staged writes. Repoint only the staging alias with `vercel alias set <previous-ready-preview-unique-url> property-intelligence-git-staging-heavenly1800.vercel.app` in the verified team scope. Confirm the alias serves the previously recorded Preview ID. Use the verified Preview alias procedure and leave production untouched. Roll back Render to its previous healthy deployment only when the release also changed the API and rollback is approved. Verify build metadata, auth, CRM access and cache-only behavior.
2. Retain migration 025 and any saved opportunities during an application rollback. Older CRM screens may lack labels for the new stage values. Review any affected records before reopening staging writes.
3. If the migration failed, check whether the transaction rolled back and ensure the release gate still blocks deployment. If database remediation is required, preserve the current state and use an explicitly approved forward fix or verified restore. Preserve the latest reservation and claim state and keep live access off through recovery.
