#!/usr/bin/env bash
set -euo pipefail

backend_url=https://property-intelligence-api-staging.onrender.com
staging_alias=property-intelligence-git-staging-heavenly1800.vercel.app

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

[[ ${GITHUB_EVENT_NAME:-} == push && ${GITHUB_REF:-} == refs/heads/staging &&
   ${GITHUB_REPOSITORY:-} == heavenly1800/Property-Intelligence- &&
   ${GITHUB_SHA:-} =~ ^[0-9a-f]{40}$ ]] || fail "Expected a staging push in the release repository."
[[ $(git rev-parse HEAD) == "$GITHUB_SHA" ]] || fail "Release checkout does not match the staging push."

github_get() {
  curl -fsS --max-time 20 -H "Authorization: Bearer ${GH_TOKEN:?}" "https://api.github.com/$1"
}

assert_current_staging() {
  local current
  current=$(github_get "repos/$GITHUB_REPOSITORY/git/ref/heads/staging" | jq -er '.object.sha')
  [[ $current == "$GITHUB_SHA" ]] || fail "A newer staging commit superseded this release."
}

vercel_get() {
  curl -fsS --max-time 20 -H "Authorization: Bearer ${VERCEL_TOKEN:?}" \
    "https://api.vercel.com/$1?teamId=${VERCEL_ORG_ID:?}"
}

render_request() {
  curl -fsS --max-time 20 -H "Authorization: Bearer ${RENDER_API_KEY:?}" \
    "https://api.render.com/v1/services/${RENDER_SERVICE_ID:?}$1" "${@:2}"
}

backend_ready() {
  local version header
  version=$(curl -fsS --max-time 20 "$backend_url/health/version") &&
    jq -e --arg sha "$GITHUB_SHA" '.environment == "staging" and .build_id == $sha' <<<"$version" >/dev/null &&
    curl -fsS --max-time 20 "$backend_url/health" | jq -e '.status == "live"' >/dev/null &&
    curl -fsS --max-time 20 "$backend_url/health/ready" |
      jq -e '.status == "ready" and .checks.supabase == true and .checks.wholesale_crm == true' >/dev/null &&
    header=$(curl -fsS --max-time 20 -D - -o /dev/null -X OPTIONS "$backend_url/auth/organizations" \
      -H "Origin: https://$staging_alias" -H 'Access-Control-Request-Method: GET' \
      -H 'Access-Control-Request-Headers: authorization,content-type') &&
    grep -Fxi "access-control-allow-origin: https://$staging_alias" <<<"${header//$'\r'/}" >/dev/null
}

deploy_backend() {
  local service id result status previous
  service=$(render_request '')
  jq -e --arg url "$backend_url" '.branch == "staging" and .name == "property-intelligence-api-staging"
    and (.repo | rtrimstr(".git")) == "https://github.com/heavenly1800/Property-Intelligence-"
    and .serviceDetails.url == $url and .serviceDetails.plan == "free" and .autoDeploy == "no"
    and .serviceDetails.pullRequestPreviewsEnabled == "no"' \
    <<<"$service" >/dev/null || fail "Render service does not match the approved free manual staging service."
  assert_current_staging
  if backend_ready; then
    echo "The exact staging backend is already ready."
    return
  fi
  previous=$(render_request '/deploys?limit=20' |
    jq -er '[.[].deploy | select(.status == "live")][0].id | select(test("^dep-[a-z0-9]+$"))')
  echo "Previous Render staging deployment: $previous"
  assert_current_staging
  result=$(render_request /deploys -X POST -H 'Content-Type: application/json' \
    -d "$(jq -nc --arg sha "$GITHUB_SHA" '{commitId: $sha}')")
  id=$(jq -er '.id | select(test("^dep-[a-z0-9]+$"))' <<<"$result")
  echo "Render deployment: $id"
  for ((attempt=0; attempt<60; attempt++)); do
    result=$(render_request "/deploys/$id")
    status=$(jq -er '.status' <<<"$result")
    case $status in
      live)
        jq -e --arg sha "$GITHUB_SHA" '.commit.id == $sha' <<<"$result" >/dev/null ||
          fail "Render deploy $id reports a different source commit."
        backend_ready && return 0
        ;;
      created|queued|build_in_progress|pre_deploy_in_progress|update_in_progress) ;;
      *) fail "Render deploy $id ended with status $status." ;;
    esac
    sleep 10
  done
  fail "Render deploy $id did not become healthy on the exact SHA."
}

preview_preflight() {
  local project previous
  project=$(vercel_get "v9/projects/${VERCEL_PROJECT_ID:?}")
  jq -e --arg id "$VERCEL_PROJECT_ID" '.id == $id and .name == "property-intelligence"
    and .rootDirectory == "apps/web" and .link.type == "github" and .link.productionBranch == "main"' \
    <<<"$project" >/dev/null || fail "Vercel project or its Git settings do not match staging expectations."
  previous=$(vercel_get "v4/aliases/$staging_alias" | jq -er --arg id "$VERCEL_PROJECT_ID" \
    'select(.projectId == $id) | .deploymentId | select(test("^dpl_[[:alnum:]]+$"))')
  vercel_get "v13/deployments/$previous" | jq -e --arg project "$VERCEL_PROJECT_ID" \
    '.projectId == $project and .target == null and .readyState == "READY"' >/dev/null
  echo "Previous Vercel staging Preview: $previous"
}

deploy_preview() {
  local url response id
  local -a vercel=(npx --yes vercel@69.0.0)
  assert_current_staging
  backend_ready || fail "Preview blocked until the exact staging backend is ready."
  "${vercel[@]}" pull --yes --environment=preview --git-branch=staging --token "${VERCEL_TOKEN:?}"
  "${vercel[@]}" build --token "$VERCEL_TOKEN"
  assert_current_staging
  backend_ready || fail "Staging backend changed before Preview upload."
  url=$("${vercel[@]}" deploy --prebuilt --environment=preview --token "$VERCEL_TOKEN" \
    --meta githubDeployment=1 --meta githubCommitRef=staging --meta "githubCommitSha=$GITHUB_SHA")
  [[ $url =~ ^https://[a-z0-9-]+\.vercel\.app$ ]] || fail "Unexpected Vercel deployment URL."
  response=$(vercel_get "v13/deployments/${url#https://}")
  id=$(jq -er --arg project "$VERCEL_PROJECT_ID" --arg sha "$GITHUB_SHA" \
    'select(.projectId == $project and .target == null and .readyState == "READY"
      and .meta.githubCommitRef == "staging" and .meta.githubCommitSha == $sha) | .id' <<<"$response")
  echo "Vercel Preview: $id ($url)"
  for ((attempt=0; attempt<12; attempt++)); do
    if vercel_get "v4/aliases/$staging_alias" | jq -e --arg id "$id" '.deploymentId == $id' >/dev/null; then
      echo "Verified https://$staging_alias serves the exact Ready Preview."
      return
    fi
    sleep 5
  done
  fail "The staging alias did not move to $id. Review the alias in Vercel before closing the release."
}

case ${1:-} in
  preview-preflight) preview_preflight ;;
  backend) deploy_backend ;;
  preview) deploy_preview ;;
  *) fail "Expected preview-preflight, backend, or preview." ;;
esac
