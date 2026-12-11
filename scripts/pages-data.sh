#!/usr/bin/env bash
set -euo pipefail

# A deployment is created before its Pages files go live. Use successful deployments only.
deployments=$(gh api --method GET "repos/$GITHUB_REPOSITORY/deployments" \
  -f environment=github-pages -F per_page=20 --jq '.[].id')
for deployment in $deployments; do
  status=$(gh api --method GET "repos/$GITHUB_REPOSITORY/deployments/$deployment/statuses" \
    -F per_page=1 --jq '.[0] | select(.state == "success") | .log_url, .target_url')
  if [[ $status =~ /actions/runs/([0-9]+)(/|[[:space:]]|$) ]]; then
    printf '%s\n' "${BASH_REMATCH[1]}"
    exit 0
  fi
done
