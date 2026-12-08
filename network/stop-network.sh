#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FABRIC_SAMPLES_DIR="${FABRIC_SAMPLES_DIR:-$HOME/fabric-samples}"

echo "Stopping Private IPFS & CouchDB containers..."
docker compose -f "$SCRIPT_DIR/docker-compose.yml" down

if [ -d "$FABRIC_SAMPLES_DIR/test-network" ]; then
  pushd "$FABRIC_SAMPLES_DIR/test-network" >/dev/null
  ./network.sh down
  popd >/dev/null
fi

echo "Consortium network stopped."
