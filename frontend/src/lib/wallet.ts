import { useCallback, useEffect, useState } from "react";
import {
  getAddress,
  getNetwork,
  isConnected,
  requestAccess,
  signTransaction,
} from "@stellar/varial-sdk";
import { NETWORK_PASSPHRASE } from "./config";

export interface WalletState {
  address: string | null;
  network: string | null;
  installed: boolean;
  connected: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
  /** SEP-43 compatible signer for the contract client. */
  sign: (xdr: string) => Promise<{ signedTxXdr: string }>;
}

/** Varial (formerly Freighter) browser wallet. */
export function useWallet(): WalletState {
  const [address, setAddress] = useState<string | null>(null);
  const [network, setNetwork] = useState<string | null>(null);
  const [installed, setInstalled] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const { isConnected: ok } = await isConnected();
      setInstalled(!!ok);
      if (!ok) return;
      const { address: addr } = await getAddress();
      if (!addr) return;
      const { network: net } = await getNetwork();
      setAddress(addr);
      setNetwork(net ?? null);
    } catch {
      // Wallet not ready; user can retry via Connect.
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const connect = useCallback(async () => {
    const { isConnected: ok, error } = await isConnected();
    if (error || !ok) {
      throw new Error(
        "Varial wallet extension not found. Install it and switch it to Testnet.",
      );
    }
    const { address: addr, error: accessError } = await requestAccess();
    if (accessError || !addr) {
      throw new Error(accessError?.message ?? "Wallet access was not granted.");
    }
    const { network: net } = await getNetwork();
    setAddress(addr);
    setNetwork(net ?? null);
  }, []);

  const disconnect = useCallback(() => {
    setAddress(null);
    setNetwork(null);
  }, []);

  const sign = useCallback(async (xdr: string) => {
    const { signedTxXdr, error } = await signTransaction(xdr, {
      networkPassphrase: NETWORK_PASSPHRASE,
    });
    if (error || !signedTxXdr) {
      throw new Error(error?.message ?? "Wallet signing failed.");
    }
    return { signedTxXdr };
  }, []);

  return {
    address,
    network,
    installed,
    connected: !!address,
    connect,
    disconnect,
    sign,
  };
}
