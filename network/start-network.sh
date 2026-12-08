#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
FABRIC_SAMPLES_DIR="${FABRIC_SAMPLES_DIR:-$HOME/fabric-samples}"

echo "=== [1/4] Generating ephemeral Private IPFS swarm.key (if missing) ==="
if [ ! -f "$SCRIPT_DIR/swarm.key" ]; then
  SWARM_HEX="$(openssl rand -hex 32)"
  cat > "$SCRIPT_DIR/swarm.key" <<EOF
/key/swarm/psk/1.0.0/
/base16/
$SWARM_HEX
EOF
  chmod 600 "$SCRIPT_DIR/swarm.key"
fi

echo "=== [2/4] Starting Private IPFS (Kubo + LIBP2P_FORCE_PNET=1) ==="
docker compose -f "$SCRIPT_DIR/docker-compose.yml" up -d private-ipfs

echo "=== [3/4] Checking Hyperledger Fabric test-network ==="
if [ ! -d "$FABRIC_SAMPLES_DIR/test-network" ]; then
  echo "ERROR: fabric-samples/test-network not found at $FABRIC_SAMPLES_DIR/test-network"
  echo "Set FABRIC_SAMPLES_DIR or run backend in BLOCKCHAIN_MODE=local-sim."
  exit 1
fi

pushd "$FABRIC_SAMPLES_DIR/test-network" >/dev/null
./network.sh up createChannel -c kyc-channel -ca -s couchdb

echo "=== [4/4] Deploying Shared KYC & Bad-Debt Chaincode with PDC ==="
./network.sh deployCC \
  -c kyc-channel \
  -ccn shared-kyc \
  -ccp "$ROOT_DIR/chaincode" \
  -ccl javascript \
  -cccg "$ROOT_DIR/chaincode/collections_config.json"
popd >/dev/null

echo "DONE: Fabric channel 'kyc-channel' + chaincode 'shared-kyc' (with PDC) + Private IPFS are running."
