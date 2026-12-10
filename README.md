# Agent Wallet — Stellar Hacks: Full Orbit

An AI agent wallet on Stellar testnet. The owner funds a vault, sets on-chain
spending limits, and registers an ephemeral agent key. The agent pays
allowlisted recipients on the user's behalf — never more than the per-transaction
cap, never more than the rolling 24-hour cap, never to an unknown address, and
never while the vault is paused.

Built for **Stellar Hacks: Full Orbit** ($10,000, DoraHacks). Every line is
original code written for this entry starting 10 Dec 2026.

## How it works

- **`contracts/agent-vault/`** — one original Soroban contract. The vault holds
  native XLM (via the Stellar Asset Contract) and enforces, in order, on every
  `spend`: vault not paused, recipient allowlisted (max 32), amount > 0 and
  within the per-transaction cap, rolling-24h spend within the daily cap.
  Owner-only: `set_agent`, `set_caps`, `add/remove_recipient`, `pause`/`unpause`,
  `withdraw`. The agent key can only call `spend`.
- **`frontend/`** — one-screen Vite + React + TypeScript app. Varial (Freighter)
  connects the owner wallet; the agent key is ephemeral, generated in the
  browser and funded with test XLM via Friendbot. The UI shows vault balance,
  caps with a rolling-24h spent bar, the allowlist, and an agent console that
  runs a demo payment — plus a deliberate over-cap attempt that the contract
  reverts on-chain, so the limits are visibly enforced. Attempt history is
  logged locally with explorer links.

## Live deployment (testnet)

- Vault contract: `CB3Y7OF7UBL4HPXQIQDNQFS2MP57WBSWCQMH4OAYZVVMUFLXNTYH4QFH`
  (deploy tx `2d370be37b5b25e42295f588042fb0a95f64ec9dc620e7eccccceaa9c801623d`)
- Per-transaction cap 1 XLM, daily cap 5 XLM
- Explorer: https://stellar.expert/explorer/testnet/contract/CB3Y7OF7UBL4HPXQIQDNQFS2MP57WBSWCQMH4OAYZVVMUFLXNTYH4QFH
- Details: `DEPLOY.md`

## Build and test

```sh
# Contracts (Rust 1.84+, wasm32v1-none target, Stellar CLI 30)
stellar contract build
cargo test            # 10/10 unit tests

# Frontend
cd frontend
npm install
npm run build
npm run dev
```

Frontend env (`frontend/.env`, see `.env.example`):

```sh
VITE_VAULT_CONTRACT_ID=CB3Y7OF7UBL4HPXQIQDNQFS2MP57WBSWCQMH4OAYZVVMUFLXNTYH4QFH
VITE_XLM_SAC=CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
VITE_DEMO_RECIPIENT=GBGDLPWWYHYKKANRBEFIUNC5CTLELKWYKHKFE2CWC2K62XZSBNSCLLG4
```

## Redeploy

```sh
./scripts/redeploy.sh
```

Rebuilds, deploys a fresh vault, re-funds the identities, extends TTL, and
updates `DEPLOY.md` and `frontend/.env`. (Testnet resets: if one is announced,
redeploy after it and re-verify the contract ID before submitting.)

## Testnet only

No real funds anywhere in this repo. Deployer/agent keys live outside the
repo and are never committed.
