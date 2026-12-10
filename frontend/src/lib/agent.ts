import * as StellarSdk from "@stellar/stellar-sdk";

// The demo agent is an ephemeral Ed25519 keypair generated in the browser.
// It holds no funds itself (it is funded with test XLM only so it can pay
// transaction fees) and can only call `spend` on the vault, inside the
// on-chain limits. Its secret never leaves this browser; rotating it is one
// click, and the owner can replace it on-chain with `set_agent` at any time.
// Testnet only — never use a key like this with real funds.
const STORAGE_KEY = "agent-wallet:agent-secret";

export function getAgentKeypair(): StellarSdk.Keypair {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      return StellarSdk.Keypair.fromSecret(saved);
    } catch {
      // Corrupt entry: fall through and generate a fresh key.
    }
  }
  const kp = StellarSdk.Keypair.random();
  localStorage.setItem(STORAGE_KEY, kp.secret());
  return kp;
}

export function rotateAgentKeypair(): StellarSdk.Keypair {
  const kp = StellarSdk.Keypair.random();
  localStorage.setItem(STORAGE_KEY, kp.secret());
  return kp;
}
