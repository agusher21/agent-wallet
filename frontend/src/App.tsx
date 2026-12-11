import { useCallback, useEffect, useMemo, useState } from "react";
import * as StellarSdk from "@stellar/stellar-sdk";
import {
  DEMO_RECIPIENT,
  FRIENDBOT_URL,
  VAULT_CONTRACT_ID,
  explorerAccount,
  explorerContract,
  explorerTx,
  shortAddr,
  stroopsToXlm,
  xlmToStroops,
} from "./lib/config";
import {
  friendlyError,
  getReadClient,
  getVaultClient,
  getXlmBalance,
  sentTxHash,
  unwrapResult,
  type VaultState,
} from "./lib/stellar";
import { useWallet } from "./lib/wallet";
import { getAgentKeypair, rotateAgentKeypair } from "./lib/agent";

interface HistoryEntry {
  id: string;
  time: string;
  kind: string;
  label: string;
  hash?: string;
  error?: string;
  status: "ok" | "blocked" | "error";
}

const HISTORY_KEY = "agent-wallet:history";

function loadHistory(): HistoryEntry[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export default function App() {
  const wallet = useWallet();
  const [agentKeypair, setAgentKeypair] = useState<StellarSdk.Keypair>(() =>
    getAgentKeypair(),
  );
  const [vault, setVault] = useState<VaultState | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [allowlist, setAllowlist] = useState<string[]>([]);
  const [spentWindow, setSpentWindow] = useState<bigint | null>(null);
  const [agentFunded, setAgentFunded] = useState<boolean | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Form state
  const [depositAmount, setDepositAmount] = useState("10");
  const [perTxCap, setPerTxCap] = useState("");
  const [dailyCap, setDailyCap] = useState("");
  const [newRecipient, setNewRecipient] = useState(DEMO_RECIPIENT);
  const [withdrawAmount, setWithdrawAmount] = useState("1");
  const [task, setTask] = useState("Pay 0.5 XLM to API provider for 100 credits");
  const [spendAmount, setSpendAmount] = useState("0.5");
  const [spendTo, setSpendTo] = useState(DEMO_RECIPIENT);

  const agentPubkey = agentKeypair.publicKey();
  const isOwner = !!wallet.address && !!vault && wallet.address === vault.owner;
  const agentRegistered = !!vault && vault.agent === agentPubkey;

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const client = await getReadClient();
      const state = unwrapResult((await client.get_state()).result);
      setVault(state);
      setBalance(unwrapResult((await client.get_balance()).result));
      setAllowlist((await client.get_allowlist()).result);
      setSpentWindow((await client.get_spent_window()).result);
      setPerTxCap(String(stroopsToXlm(state.per_tx_cap)));
      setDailyCap(String(stroopsToXlm(state.daily_cap)));
      const funded = await getXlmBalance(agentPubkey);
      setAgentFunded(funded !== null && funded > 0);
    } catch (e) {
      setNotice({ kind: "err", text: `Could not read vault state: ${friendlyError(e)}` });
    } finally {
      setLoading(false);
    }
  }, [agentPubkey]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const pushHistory = useCallback((entry: Omit<HistoryEntry, "id" | "time">) => {
    setHistory((prev) => {
      const next = [
        {
          ...entry,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          time: new Date().toISOString(),
        },
        ...prev,
      ].slice(0, 30);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const runOwnerTx = useCallback(
    async (
      label: string,
      fn: (client: Awaited<ReturnType<typeof getVaultClient>>) => Promise<unknown>,
    ) => {
      if (!wallet.address) {
        setNotice({ kind: "err", text: "Connect the owner wallet first." });
        return;
      }
      setBusy(label);
      setNotice(null);
      try {
        const client = await getVaultClient({
          publicKey: wallet.address,
          signTransaction: wallet.sign,
        });
        const assembled = (await fn(client)) as {
          signAndSend: () => Promise<{
            sendTransactionResponse?: { hash: string };
          }>;
        };
        const sent = await assembled.signAndSend();
        const hash = sentTxHash(sent);
        setNotice({ kind: "ok", text: `${label} confirmed on testnet.` });
        pushHistory({ kind: label, label, hash, status: "ok" });
        await refresh();
      } catch (e) {
        setNotice({ kind: "err", text: `${label} failed: ${friendlyError(e)}` });
        pushHistory({ kind: label, label, error: friendlyError(e), status: "error" });
      } finally {
        setBusy(null);
      }
    },
    [wallet, pushHistory, refresh],
  );

  // Owner actions ------------------------------------------------------------
  const doDeposit = () =>
    runOwnerTx("Deposit", async (c) => c.deposit({ amount: xlmToStroops(parseFloat(depositAmount) || 0) }));
  const doSaveCaps = () =>
    runOwnerTx("Set caps", async (c) =>
      c.set_caps({
        per_tx_cap: xlmToStroops(parseFloat(perTxCap) || 0),
        daily_cap: xlmToStroops(parseFloat(dailyCap) || 0),
      }),
    );
  const doAddRecipient = () =>
    runOwnerTx("Add recipient", async (c) => c.add_recipient({ addr: newRecipient.trim() }));
  const doRemoveRecipient = (addr: string) =>
    runOwnerTx("Remove recipient", async (c) => c.remove_recipient({ addr }));
  const doRegisterAgent = () =>
    runOwnerTx("Register agent", async (c) => c.set_agent({ new_agent: agentPubkey }));
  const doPause = () =>
    runOwnerTx(vault?.paused ? "Unpause" : "Pause", async (c) =>
      vault?.paused ? c.unpause() : c.pause(),
    );
  const doWithdraw = () =>
    runOwnerTx("Withdraw", async (c) =>
      c.withdraw({ amount: xlmToStroops(parseFloat(withdrawAmount) || 0) }),
    );

  // Agent actions ------------------------------------------------------------
  const runAgentSpend = useCallback(
    async (to: string, amountXlm: number, label: string) => {
      setBusy(label);
      setNotice(null);
      try {
        const client = await getVaultClient({
          publicKey: agentPubkey,
          signTransaction: agentKeypair,
        });
        const tx = await client.spend({ to, amount: xlmToStroops(amountXlm) });
        const sent = await tx.signAndSend();
        const hash = sentTxHash(sent);
        setNotice({
          kind: "ok",
          text: `Agent paid ${amountXlm} XLM to ${shortAddr(to)} on-chain.`,
        });
        pushHistory({
          kind: "Agent spend",
          label: `Agent paid ${amountXlm} XLM to ${shortAddr(to)}`,
          hash,
          status: "ok",
        });
        await refresh();
      } catch (e) {
        const msg = friendlyError(e);
        setNotice({ kind: "err", text: `Agent spend blocked: ${msg}` });
        pushHistory({
          kind: "Agent spend",
          label: `Agent tried to pay ${amountXlm} XLM to ${shortAddr(to)}`,
          error: msg,
          status: "blocked",
        });
      } finally {
        setBusy(null);
      }
    },
    [agentKeypair, agentPubkey, pushHistory, refresh],
  );

  const doRunAgent = () => {
    const taskMatch = task.match(/([0-9]+(?:\.[0-9]+)?)\s*XLM/i);
    const amount = taskMatch ? parseFloat(taskMatch[1]) : parseFloat(spendAmount) || 0;
    runAgentSpend(spendTo, amount, "Run agent");
  };

  const doOverCap = () => {
    if (!vault) return;
    const over = stroopsToXlm(vault.per_tx_cap) + 0.1;
    runAgentSpend(spendTo, over, "Over-cap attempt");
  };

  const fundAgent = useCallback(async () => {
    setBusy("Fund agent");
    try {
      const res = await fetch(`${FRIENDBOT_URL}?addr=${agentPubkey}`);
      const data = await res.json();
      if (!data.successful) throw new Error("Friendbot did not fund the account.");
      setNotice({ kind: "ok", text: "Agent key funded with 10,000 test XLM." });
      await refresh();
    } catch (e) {
      setNotice({
        kind: "err",
        text: `Friendbot funding failed: ${friendlyError(e)}. Fund ${shortAddr(agentPubkey)} manually at friendbot.stellar.org.`,
      });
    } finally {
      setBusy(null);
    }
  }, [agentPubkey, refresh]);

  const fundWallet = useCallback(async () => {
    if (!wallet.address) return;
    setBusy("Fund wallet");
    try {
      const res = await fetch(`${FRIENDBOT_URL}?addr=${wallet.address}`);
      const data = await res.json();
      if (!data.successful) throw new Error("Friendbot did not fund the account.");
      setNotice({ kind: "ok", text: "Wallet funded with 10,000 test XLM." });
    } catch (e) {
      setNotice({ kind: "err", text: `Friendbot funding failed: ${friendlyError(e)}` });
    } finally {
      setBusy(null);
    }
  }, [wallet.address]);

  const rotateAgent = useCallback(() => {
    setAgentKeypair(rotateAgentKeypair());
    setNotice({
      kind: "ok",
      text: "New agent key generated. Register it on-chain to use it.",
    });
  }, []);

  const spentPct = useMemo(() => {
    if (!vault || !spentWindow) return 0;
    if (vault.daily_cap === 0n) return 0;
    return Math.min(100, (Number(spentWindow) / Number(vault.daily_cap)) * 100);
  }, [vault, spentWindow]);

  return (
    <div className="page">
      <header className="header">
        <div>
          <h1>Agent Wallet</h1>
          <p className="subtitle">
            An AI agent that pays on your behalf — inside on-chain limits you set.
          </p>
        </div>
        <div className="header-right">
          <span className="badge">Stellar Testnet</span>
          {wallet.connected ? (
            <div className="wallet-box">
              <span title={wallet.address ?? ""}>{shortAddr(wallet.address ?? "")}</span>
              <button className="btn small" onClick={wallet.disconnect}>Disconnect</button>
            </div>
          ) : (
            <button className="btn primary" onClick={() => wallet.connect().catch((e) => setNotice({ kind: "err", text: friendlyError(e) }))}>
              Connect Varial wallet
            </button>
          )}
        </div>
      </header>

      {notice && (
        <div className={`notice ${notice.kind === "ok" ? "ok" : "err"}`}>{notice.text}</div>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Vault</h2>
          <button className="btn small" onClick={refresh} disabled={loading}>
            {loading ? "Syncing…" : "Refresh"}
          </button>
        </div>
        <div className="kv">
          <span>Contract</span>
          <a href={explorerContract(VAULT_CONTRACT_ID)} target="_blank" rel="noreferrer">
            {shortAddr(VAULT_CONTRACT_ID)} ↗
          </a>
        </div>
        <div className="kv">
          <span>Balance</span>
          <strong>{balance === null ? "—" : `${stroopsToXlm(balance).toLocaleString()} XLM`}</strong>
        </div>
        <div className="kv">
          <span>Status</span>
          <strong>{vault?.paused ? "Paused (kill-switch on)" : "Active"}</strong>
        </div>
        <div className="kv">
          <span>Rolling 24h spent</span>
          <strong>
            {spentWindow === null || !vault
              ? "—"
              : `${stroopsToXlm(spentWindow).toLocaleString()} / ${stroopsToXlm(vault.daily_cap).toLocaleString()} XLM`}
          </strong>
        </div>
        <div className="bar">
          <div className="bar-fill" style={{ width: `${spentPct}%` }} />
        </div>
        <div className="row">
          <button className="btn danger" disabled={!isOwner || busy !== null} onClick={doPause}>
            {vault?.paused ? "Resume vault" : "Pause vault"}
          </button>
          <input
            type="number"
            min="0"
            step="0.1"
            value={withdrawAmount}
            onChange={(e) => setWithdrawAmount(e.target.value)}
            aria-label="Withdraw amount in XLM"
          />
          <button className="btn" disabled={!isOwner || busy !== null} onClick={doWithdraw}>
            Withdraw XLM
          </button>
          {!isOwner && (
            <span className="hint">Owner-only actions need the owner wallet connected.</span>
          )}
        </div>
      </section>

      <section className="card">
        <h2>Owner setup</h2>
        <div className="row">
          <input
            type="number"
            min="0"
            step="1"
            value={depositAmount}
            onChange={(e) => setDepositAmount(e.target.value)}
            aria-label="Deposit amount in XLM"
          />
          <button className="btn primary" disabled={!isOwner || busy !== null} onClick={doDeposit}>
            Fund vault (deposit XLM)
          </button>
          <button className="btn" disabled={!wallet.connected || busy !== null} onClick={fundWallet}>
            Get test XLM (Friendbot)
          </button>
        </div>
        <div className="row">
          <label>
            Per-transaction cap (XLM)
            <input type="number" min="0" step="0.1" value={perTxCap} onChange={(e) => setPerTxCap(e.target.value)} />
          </label>
          <label>
            Daily cap (XLM)
            <input type="number" min="0" step="0.5" value={dailyCap} onChange={(e) => setDailyCap(e.target.value)} />
          </label>
          <button className="btn" disabled={!isOwner || busy !== null} onClick={doSaveCaps}>
            Save caps
          </button>
        </div>
        <div className="row">
          <input
            type="text"
            value={newRecipient}
            onChange={(e) => setNewRecipient(e.target.value)}
            placeholder="Recipient G… address"
            aria-label="Recipient address"
          />
          <button className="btn" disabled={!isOwner || busy !== null} onClick={doAddRecipient}>
            Add recipient
          </button>
        </div>
        <ul className="list">
          {allowlist.map((addr) => (
            <li key={addr}>
              <a href={explorerAccount(addr)} target="_blank" rel="noreferrer">
                {shortAddr(addr)}
              </a>
              <span className="mono">{addr}</span>
              <button className="btn small danger-outline" disabled={!isOwner || busy !== null} onClick={() => doRemoveRecipient(addr)}>
                Remove
              </button>
            </li>
          ))}
          {allowlist.length === 0 && <li className="hint">Allowlist is empty — add a recipient to let the agent pay anyone.</li>}
        </ul>
        <p className="hint">Allowlist max 32 recipients. The agent can only pay allowlisted addresses, and only up to the caps.</p>
      </section>

      <section className="card">
        <h2>Agent console</h2>
        <div className="kv">
          <span>Agent key</span>
          <a href={explorerAccount(agentPubkey)} target="_blank" rel="noreferrer">
            {shortAddr(agentPubkey)} ↗
          </a>
        </div>
        <div className="kv">
          <span>Registered on-chain</span>
          <strong>{agentRegistered ? "Yes" : "No — register it below"}</strong>
        </div>
        <div className="kv">
          <span>Agent funded (fees)</span>
          <strong>{agentFunded === null ? "—" : agentFunded ? "Yes" : "No"}</strong>
        </div>
        <div className="row">
          <button className="btn" disabled={busy !== null} onClick={fundAgent}>
            Fund agent key (Friendbot)
          </button>
          <button className="btn" disabled={!isOwner || busy !== null || agentRegistered} onClick={doRegisterAgent}>
            Register this agent key
          </button>
          <button className="btn" disabled={busy !== null} onClick={rotateAgent}>
            Rotate agent key
          </button>
        </div>
        <p className="hint">
          The agent key is ephemeral and lives only in this browser. It holds no vault funds
          and cannot change caps, the allowlist, or withdraw. If it leaks, rotate it or pause the vault.
        </p>
        <div className="row">
          <input
            type="text"
            value={task}
            onChange={(e) => setTask(e.target.value)}
            placeholder="Task, e.g. Pay 0.5 XLM to API provider for 100 credits"
            aria-label="Agent task"
          />
        </div>
        <div className="row">
          <select value={spendTo} onChange={(e) => setSpendTo(e.target.value)} aria-label="Payee">
            {allowlist.map((addr) => (
              <option key={addr} value={addr}>{shortAddr(addr)}</option>
            ))}
            {allowlist.length === 0 && <option value={DEMO_RECIPIENT}>{shortAddr(DEMO_RECIPIENT)}</option>}
          </select>
          <input
            type="number"
            min="0"
            step="0.1"
            value={spendAmount}
            onChange={(e) => setSpendAmount(e.target.value)}
            aria-label="Spend amount in XLM"
          />
          <button
            className="btn primary"
            disabled={busy !== null || !agentRegistered || agentFunded !== true}
            onClick={doRunAgent}
          >
            {busy === "Run agent" ? "Running…" : "Run agent"}
          </button>
          <button
            className="btn danger-outline"
            disabled={busy !== null || !agentRegistered || agentFunded !== true || !vault}
            onClick={doOverCap}
          >
            Try over-cap payment
          </button>
        </div>
        <p className="hint">
          “Run agent” pays from the vault with the agent key. “Try over-cap payment” deliberately
          attempts a spend above the per-transaction cap — the contract reverts it on-chain, and the
          rejection is shown here as proof the limits hold.
        </p>
      </section>

      <section className="card">
        <h2>History</h2>
        {history.length === 0 ? (
          <p className="hint">No attempts yet. Run the agent above — successes and blocked attempts are logged here with their transaction hashes.</p>
        ) : (
          <ul className="list history">
            {history.map((h) => (
              <li key={h.id}>
                <span className={`pill ${h.status}`}>{h.status === "ok" ? "Executed" : h.status === "blocked" ? "Blocked" : "Failed"}</span>
                <span>{h.label}</span>
                {h.hash && (
                  <a href={explorerTx(h.hash)} target="_blank" rel="noreferrer">
                    {h.hash.slice(0, 8)}… ↗
                  </a>
                )}
                {h.error && <span className="err-text">{h.error}</span>}
                <span className="hint">{new Date(h.time).toLocaleTimeString()}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer>
        <p>
          Agent Wallet — Stellar Hacks: Full Orbit entry. Testnet only; no real funds.
          Vault contract{" "}
          <a href={explorerContract(VAULT_CONTRACT_ID)} target="_blank" rel="noreferrer">
            {shortAddr(VAULT_CONTRACT_ID)}
          </a>
          . One original Soroban contract, one-screen app.
        </p>
      </footer>
    </div>
  );
}
