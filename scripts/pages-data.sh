#!/usr/bin/env bash
set -euo pipefail

# GitHub can mark the environment successful even when the publish step was skipped.
deployments=$(gh api --method GET "repos/$GITHUB_REPOSITORY/deployments" \
  -f environment=github-pages -F per_page=20 --jq '.[].id')
for deployment in $deployments; do
  status=$(gh api --method GET "repos/$GITHUB_REPOSITORY/deployments/$deployment/statuses" \
    -F per_page=1 --jq '.[0] | select(.state == "success" or .state == "failure" or .state == "inactive") | .log_url, .target_url')
  if [[ $status =~ /actions/runs/([0-9]+)/job/([0-9]+)(/|[[:space:]]|$) ]]; then
    run_id=${BASH_REMATCH[1]}
    job_id=${BASH_REMATCH[2]}
    published=$(gh api "repos/$GITHUB_REPOSITORY/actions/jobs/$job_id" \
      --jq 'any(.steps[]; .name == "Deploy to GitHub Pages" and .conclusion == "success")')
    if [[ "$published" == true ]]; then
      printf '%s\n' "$run_id"
      exit 0
    fi
  fi
done
