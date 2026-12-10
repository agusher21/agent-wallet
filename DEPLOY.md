# Agent Vault deployment (testnet)

- Vault contract: `CB3Y7OF7UBL4HPXQIQDNQFS2MP57WBSWCQMH4OAYZVVMUFLXNTYH4QFH`
- Deployed: 2026-12-10 (UTC) — deploy tx `2d370be37b5b25e42295f588042fb0a95f64ec9dc620e7eccccceaa9c801623d`
- Hello-world contract (pipeline proof): `CD3YXQNNJ5WO6V3VRK3DVXESZDJIVFYLCHSXS723PZ7SLKJCNHY4UUPQ` — deploy tx `dd7718645e1ba5eb67018a1dddb5a8981c4a214c30578c68584c0430804c270a`, invoke `hello --to world` returned `["Hello","world"]`
- Owner (deployer): `GDTXBHQ45OOVVIMMHDRJEDLAMHDTPS4TKTDEBTRKB5AN5GOD6T4KD6RA` (funded via Friendbot, tx `3ccd1c09beaaba35e3e9d6ebd27240e761b0ef29198445fcec0dad7a0fb78903`)
- Agent: `GBFCABTU24UKGFNV5EW7CZCXH26UCE3T5X5TRAUTXQ5MSN3JCKPPYJDG` (funded via Friendbot, tx hash prefix `6aef2c35c0ff226c`)
- Recipient (demo payee): `GBGDLPWWYHYKKANRBEFIUNC5CTLELKWYKHKFE2CWC2K62XZSBNSCLLG4`
- Token (native XLM SAC): `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- Per-transaction cap: 10000000 stroops (1 XLM)
- Daily cap: 50000000 stroops (5 XLM)
- Verified on-chain 10 Dec 2026: `get_state` returns owner/agent/token/caps above, `paused: false`, `get_balance` 0 (unfunded — funding is part of end-to-end verification)
- Explorer: https://stellar.expert/explorer/testnet/contract/CB3Y7OF7UBL4HPXQIQDNQFS2MP57WBSWCQMH4OAYZVVMUFLXNTYH4QFH

## Network notes (VM)

- The Stellar CLI cannot use this VM's egress proxy (Connect errors on every
  network call). All CLI network ops go through the local relay
  `scripts/rpc-relay.mjs` (`--rpc-url http://127.0.0.1:18080` plus
  `--network-passphrase "Test SDF Network ; September 2015"`).
- Friendbot funding works via curl (proxy-aware).
- Testnet RPC was intermittently unresponsive through the proxy on 10 Dec
  2026 (~15:00 WIB, stalls) then recovered; retry if a deploy times out.
- Live testnet protocol version: 30 (RPC `getNetwork`, 10 Dec 2026);
  soroban-sdk 30.0.0 in use.

Redeploy any time with `./scripts/redeploy.sh` (rebuilds + redeploys +
re-funds + updates the frontend env).
