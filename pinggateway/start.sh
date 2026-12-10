#!/bin/sh
set -eu

INSTANCE_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PROJECT_DIR=$(dirname "$INSTANCE_DIR")
# The runtime symlink avoids word-splitting in the bundled launcher's path handling.
JAVA_HOME=/opt/homebrew/opt/openjdk
export JAVA_HOME

. "$PROJECT_DIR/.env"
: "${SIDEBAND_SHARED_SECRET:?SIDEBAND_SHARED_SECRET is required in .env}"
GTSECRET=$SIDEBAND_SHARED_SECRET
export GTSECRET

exec "$INSTANCE_DIR/runtime/bin/start.sh" "$INSTANCE_DIR"
