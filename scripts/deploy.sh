#!/usr/bin/env bash
# Deploy the official Ping chart and preserve the Sideband shared secret.
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -f "${ROOT_DIR}/.env" ]]; then
  set -a
  source "${ROOT_DIR}/.env"
  set +a
fi

ensure_sideband_secret() {
  if ! kubectl get secret ai-paz-demo-sideband >/dev/null 2>&1; then
    secret="${SIDEBAND_SHARED_SECRET:-$(openssl rand -hex 32)}"
    kubectl create secret generic ai-paz-demo-sideband \
      --from-literal="SECRET_HEADER_VALUE=${secret}"
  fi
}

ensure_sideband_secret

helm repo add pingidentity https://helm.pingidentity.com/ --force-update
helm upgrade --install ai-paz-demo pingidentity/ping-devops \
  --version 0.15.0 \
  --values "${ROOT_DIR}/values.yaml"

# Upgrades prune the old chart-managed Secret; restore the same value afterward.
ensure_sideband_secret
