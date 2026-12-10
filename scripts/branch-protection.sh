#!/bin/sh
# PREPARED ONLY — not applied. Review, then run with an admin token:
#   scripts/branch-protection.sh nardineElhasia/360workspacenadine
# Needs: gh auth (repo admin). Private repos need GitHub Pro/Team for branch protection.
set -e
repo="${1:?usage: branch-protection.sh owner/repo}"
for branch in development main; do
  gh api -X PUT "repos/$repo/branches/$branch/protection" --input - <<JSON
{
  "required_status_checks": { "strict": true, "contexts": ["Lint, types, tests, build", "Branch flow"] },
  "enforce_admins": true,
  "required_pull_request_reviews": { "required_approving_review_count": 0, "dismiss_stale_reviews": true },
  "restrictions": null,
  "required_linear_history": false,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_conversation_resolution": true
}
JSON
done
# feature -> development -> main is enforced by the "Branch flow" required check in ci.yml.
