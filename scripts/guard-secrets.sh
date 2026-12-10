#!/bin/sh
# Blocks sensitive files from being committed. Receives staged file paths as arguments.
# Allowed: .env.schema, .env.example. Blocked: other .env*, credentials, keys, .data files.
status=0
for f in "$@"; do
  base=$(basename "$f")
  case "$base" in
    .env.schema | .env.example) continue ;;
    .env | .env.* | *.env) reason="environment file" ;;
    credentials | credentials.* | *credentials*.json | *secret*.json | service-account*.json) reason="credentials file" ;;
    *.pem | *.key | *.p12 | *.pfx | id_rsa | id_ed25519) reason="private key" ;;
    *.data) reason="data file" ;;
    *) case "$f" in *.data/* | .data/*) reason="data directory" ;; *) continue ;; esac ;;
  esac
  echo "BLOCKED: $f ($reason). Remove it from the commit: git restore --staged \"$f\"" >&2
  status=1
done
exit $status
