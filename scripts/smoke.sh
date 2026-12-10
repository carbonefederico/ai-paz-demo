#!/usr/bin/env bash
# Run two real decisions against the PAZ Sideband endpoint.
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -f "${ROOT_DIR}/.env" ]]; then
  set -a
  source "${ROOT_DIR}/.env"
  set +a
fi

: "${SIDEBAND_SHARED_SECRET:?Set SIDEBAND_SHARED_SECRET in .env or the environment}"
port="${PAZ_PORT_FORWARD:-18443}"
if [[ -z "${PAZ_SIDEBAND_OVERRIDE:-}" ]] && ! nc -z localhost "${port}" 2>/dev/null; then
  echo "Start: kubectl port-forward pod/ai-paz-demo-pingauthorize-0 ${port}:1443" >&2
  exit 1
fi

# The chart uses an internal self-signed certificate for this lab-only test.
NODE_TLS_REJECT_UNAUTHORIZED=0 \
PAZ_SIDEBAND_URL="${PAZ_SIDEBAND_OVERRIDE:-https://localhost:${port}/sideband/request}" \
MCP_AUD="${MCP_AUD:-https://ai-paz-demo-ag.ping-devops.com/mcp/portfolio}" \
SIDEBAND_SHARED_SECRET="${SIDEBAND_SHARED_SECRET}" \
node "${ROOT_DIR}/scripts/smoke.mjs"
