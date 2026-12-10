// Public configuration for the Agent Wallet demo (Stellar testnet).
// Nothing here is a secret: contract ids and public addresses are public.
// On redeploy, update VITE_VAULT_CONTRACT_ID (see scripts/redeploy.sh),
// or edit the fallback below.
export const VAULT_CONTRACT_ID =
  import.meta.env.VITE_VAULT_CONTRACT_ID ??
  "CB3Y7OF7UBL4HPXQIQDNQFS2MP57WBSWCQMH4OAYZVVMUFLXNTYH4QFH";

export const XLM_SAC =
  import.meta.env.VITE_XLM_SAC ??
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export const DEMO_RECIPIENT =
  import.meta.env.VITE_DEMO_RECIPIENT ??
  "GBGDLPWWYHYKKANRBEFIUNC5CTLELKWYKHKFE2CWC2K62XZSBNSCLLG4";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";

export const STROOPS_PER_XLM = 10_000_000;

export const explorerTx = (hash: string) =>
  `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const explorerContract = (id: string) =>
  `https://stellar.expert/explorer/testnet/contract/${id}`;
export const explorerAccount = (id: string) =>
  `https://stellar.expert/explorer/testnet/account/${id}`;

export function xlmToStroops(xlm: number): bigint {
  return BigInt(Math.round(xlm * STROOPS_PER_XLM));
}

export function stroopsToXlm(stroops: bigint | number): number {
  return Number(stroops) / STROOPS_PER_XLM;
}

export function shortAddr(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}
