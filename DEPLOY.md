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

## End-to-end verification (10 Dec 2026, CLI-driven, testnet)

- Deposit 10 XLM (owner): tx `716c463288c53e85f4a7fe1e0fc391f3a25d75d158a46603c7d2c92cd0f9fede`
- Add demo recipient to allowlist (owner): tx `7ae4682e9e9319b1c77e681374e57e3f15d8f09e16c5499b641053c1afdf7d3e`
- Agent spend 0.5 XLM to demo recipient: tx `603d3a223e2be8187c095f60b8423fd20a85532f342ea2932dc993debde7dce9` (Spend event, window_total 5000000); vault balance after: 9.5 XLM, rolling-24h spent 0.5 XLM
- Over-cap attempt (agent, 2 XLM > 1 XLM per-tx cap): reverted on-chain, `Error(Contract, #4)` OverPerTxCap
- Unknown-recipient attempt (agent, stranger `GB7TQQEUFQPX4J2TKDEPILDKUEGEJ5PSOSZQN3GPQW2K2ESGMK3EOYAX`): reverted, `Error(Contract, #6)` NotAllowlisted
- Pause (owner): tx `382f023825c6f387c66eaf8dce6e480d683e3fc25516ede6c3044d33ffb05ba7`; spend while paused reverted, `Error(Contract, #7)` Paused
- Unpause (owner): tx `95331d756c8eb7aba8f8333c7bf44c3444855b556e66f35e66190df42528ba99`
- Withdraw 1 XLM (owner): tx `21969749167ec57c3cfddf31895417b49760e6bceefac1ca0f0ed563537e3450`; final vault balance 8.5 XLM
- Notes: the first agent spend failed with `Error(Contract, #14)` because the demo recipient account did not exist on-chain and 0.5 XLM is below the 1 XLM minimum account balance; funding the recipient via Friendbot (tx `74a7b3ee5f892602032b3b8fc401821c933fd2408c57d6375f2e282a2202633a`) fixed it. The UI's Friendbot button funds the agent key; recipients must exist (funded) before the agent pays them — the UI surfaces the contract error if not.
