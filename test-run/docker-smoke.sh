#!/usr/bin/env bash
set -euo pipefail

root=$(dirname "$(dirname "$(realpath "$0")")")
export SMOKE_DB_PASSWORD
SMOKE_DB_PASSWORD=$(openssl rand -hex 24)
project="kb-smoke-$(openssl rand -hex 8)"
compose=(docker compose --env-file /dev/null --project-name "$project" --file "$root/test-run/docker-smoke.compose.yml")
cleanup() {
  status=$?
  if [[ $status != 0 ]]; then "${compose[@]}" logs --no-color || true; fi
  "${compose[@]}" down --volumes --remove-orphans || { if [[ $status == 0 ]]; then status=1; fi; }
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${compose[@]}" up --wait --wait-timeout 90
binding=$("${compose[@]}" port app 3000)
node "$root/test-run/realtime-probe.ts" --local-smoke "http://$binding"
