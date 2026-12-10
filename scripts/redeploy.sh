#!/usr/bin/env bash
# One-command redeploy of the Agent Vault to Stellar testnet.
# Use after a testnet reset, or to redeploy a new vault build.
# Rebuilds the wasm, deploys a fresh vault with the same constructor args,
# funds the deployer + agent accounts via Friendbot if needed, extends the
# contract TTL, and updates the frontend env with the new contract id.
#
# The Stellar CLI cannot use this VM's egress proxy, so all network calls go
# through the local RPC relay (scripts/rpc-relay.mjs), started and stopped
# by this script. Friendbot funding uses curl (proxy-aware).
#
# Usage: ./scripts/redeploy.sh
# Output: new vault contract id (also written to DEPLOY.md + frontend/.env)
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"

OWNER=$(stellar keys public-key deployer)
AGENT=$(stellar keys public-key agent)
TOKEN="CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC" # native XLM SAC, testnet
PER_TX_CAP=10000000   # 1 XLM in stroops
DAILY_CAP=50000000    # 5 XLM in stroops
PASSPHRASE="Test SDF Network ; September 2015"
RPC_PORT=18080

echo "== building vault =="
stellar contract build --package agent-vault

echo "== starting local RPC relay =="
node scripts/rpc-relay.mjs > /tmp/rpc-relay.log 2>&1 &
RELAY_PID=$!
trap 'kill $RELAY_PID 2>/dev/null || true' EXIT
sleep 2

echo "== deploying vault =="
VAULT_ID=$(stellar contract deploy \
  --wasm target/wasm32v1-none/release/agent_vault.wasm \
  --source-account deployer \
  --network testnet \
  --rpc-url "http://127.0.0.1:${RPC_PORT}" \
  --network-passphrase "$PASSPHRASE" \
  --alias agent-vault \
  -- \
  --owner "$OWNER" \
  --agent "$AGENT" \
  --token "$TOKEN" \
  --per_tx_cap "$PER_TX_CAP" \
  --daily_cap "$DAILY_CAP" | tail -1)
echo "vault contract: $VAULT_ID"

echo "== extending TTL =="
stellar contract extend \
  --id "$VAULT_ID" \
  --source-account deployer \
  --network testnet \
  --rpc-url "http://127.0.0.1:${RPC_PORT}" \
  --network-passphrase "$PASSPHRASE" \
  --ledgers-to-extend 535680 || echo "extend skipped (non-fatal)"

echo "== funding accounts via Friendbot (if needed) =="
for ADDR in "$OWNER" "$AGENT"; do
  curl -s --max-time 60 "https://friendbot.stellar.org?addr=$ADDR" | grep -q '"successful": true' \
    && echo "funded $ADDR" || echo "fund skipped/failed for $ADDR (may already be funded)"
done

echo "== recording deployment =="
cat > DEPLOY.md <<EOF
# Agent Vault deployment (testnet)

- Vault contract: \`$VAULT_ID\`
- Deployed: $(date -u +%Y-%m-%dT%H:%M:%SZ) (UTC)
- Owner (deployer): \`$OWNER\`
- Agent: \`$AGENT\`
- Token (native XLM SAC): \`$TOKEN\`
- Per-transaction cap: $PER_TX_CAP stroops (1 XLM)
- Daily cap: $DAILY_CAP stroops (5 XLM)
- Explorer: https://stellar.expert/explorer/testnet/contract/$VAULT_ID

Redeploy any time with \`./scripts/redeploy.sh\` (rebuilds + redeploys +
re-funds + updates the frontend env).
EOF
if [ -f frontend/.env ]; then
  sed -i "s|^VITE_VAULT_CONTRACT_ID=.*|VITE_VAULT_CONTRACT_ID=$VAULT_ID|" frontend/.env
  echo "frontend/.env updated"
fi

echo "== done: $VAULT_ID =="
