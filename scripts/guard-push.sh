#!/bin/sh
# Blocks direct pushes to protected branches (development, main). Reads pre-push stdin lines:
# <local ref> <local sha> <remote ref> <remote sha>
status=0
while read -r _ _ remote_ref _; do
  case "$remote_ref" in
    refs/heads/main | refs/heads/development)
      echo "BLOCKED: direct push to ${remote_ref#refs/heads/}. Push a feature branch and open a Pull Request (feature -> development -> main)." >&2
      status=1 ;;
  esac
done
exit $status
