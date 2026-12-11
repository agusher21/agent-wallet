import * as StellarSdk from "@stellar/stellar-sdk";
import { contract } from "@stellar/stellar-sdk";
import {
  HORIZON_URL,
  NETWORK_PASSPHRASE,
  RPC_URL,
  VAULT_CONTRACT_ID,
} from "./config";

export interface VaultState {
  owner: string;
  agent: string;
  token: string;
  per_tx_cap: bigint;
  daily_cap: bigint;
  paused: boolean;
}

/**
 * stellar-sdk v17 wraps contract methods that return Rust `Result<T, E>` in
 * an Ok/Err object ({ value } / { error }) instead of the raw value. Plain
 * returns (i128, Vec, bool) come back unwrapped. Methods below that return
 * `Result<..., VaultError>` in the contract must be unwrapped with
 * `unwrapResult` before use — reading `.result` directly gives an object,
 * so `state.per_tx_cap` is undefined and every derived number becomes NaN.
 */
export interface ContractResult<T> {
  isOk(): boolean;
  unwrap(): T;
  unwrapErr(): { message: string };
}

export function unwrapResult<T>(r: ContractResult<T>): T {
  if (r.isOk()) return r.unwrap();
  throw new Error(r.unwrapErr().message);
}

/** Typed view of the vault contract's methods (named-arg objects). */
export interface VaultContract {
  get_state: (
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<ContractResult<VaultState>>>;
  get_allowlist: (
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<string[]>>;
  get_spent_window: (
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<bigint>>;
  get_balance: (
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<ContractResult<bigint>>>;
  deposit: (
    args: { amount: bigint },
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
  set_agent: (
    args: { new_agent: string },
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
  set_caps: (
    args: { per_tx_cap: bigint; daily_cap: bigint },
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
  add_recipient: (
    args: { addr: string },
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
  remove_recipient: (
    args: { addr: string },
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
  spend: (
    args: { to: string; amount: bigint },
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
  pause: (
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
  unpause: (
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
  withdraw: (
    args: { amount: bigint },
    opts?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
}

export async function getVaultClient(opts: {
  publicKey?: string;
  signTransaction?: contract.ClientOptions["signTransaction"];
}): Promise<contract.Client & VaultContract> {
  return contract.Client.from<VaultContract>({
    contractId: VAULT_CONTRACT_ID,
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    publicKey: opts.publicKey,
    signTransaction: opts.signTransaction,
  });
}

/** Read-only client (simulation only, no signer needed). */
export async function getReadClient(): Promise<
  contract.Client & VaultContract
> {
  return getVaultClient({});
}

export function sentTxHash(sent: {
  sendTransactionResponse?: { hash: string } | undefined;
}): string | undefined {
  return sent.sendTransactionResponse?.hash;
}

/** Turn an SDK/contract error into one readable line. */
export function friendlyError(e: unknown): string {
  if (e instanceof Error) {
    const msg = e.message || "Unknown error";
    // Contract errors surface with their enum name in the message.
    for (const name of [
      "OverPerTxCap",
      "OverDailyCap",
      "NotAllowlisted",
      "Paused",
      "InvalidAmount",
      "InvalidCaps",
      "AllowlistFull",
      "AlreadyAllowlisted",
      "NotInAllowlist",
      "InsufficientBalance",
      "NotInitialized",
    ]) {
      if (msg.includes(name)) return `Contract rejected the call: ${name}`;
    }
    if (msg.includes("User rejected") || msg.includes("rejected")) {
      return "Signing rejected in the wallet.";
    }
    return msg.length > 300 ? `${msg.slice(0, 300)}…` : msg;
  }
  return String(e);
}

/** Classic XLM balance of an account (via Horizon). Returns null if unfunded. */
export async function getXlmBalance(address: string): Promise<number | null> {
  const res = await fetch(`${HORIZON_URL}/accounts/${address}`);
  if (!res.ok) return null;
  const data = await res.json();
  const native = (data.balances as Array<{ asset_type: string; balance: string }>).find(
    (b) => b.asset_type === "native",
  );
  return native ? parseFloat(native.balance) : null;
}

export { StellarSdk };
