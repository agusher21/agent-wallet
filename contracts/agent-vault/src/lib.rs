//! Agent Vault — a spending-limited vault for an AI agent on Stellar.
//!
//! The owner funds the vault with XLM (via the native Stellar Asset Contract).
//! A registered agent key may only call `spend`, and only inside on-chain
//! policy: the vault must not be paused, the recipient must be allowlisted
//! (max 32), the amount must fit the per-transaction cap, and the rolling
//! 24-hour spend must fit the daily cap. The agent key holds no funds and
//! cannot change limits, the allowlist, or withdraw. The owner can pause
//! (kill-switch), rotate the agent, change caps, or withdraw at any time.
//!
//! Original code written for the Stellar Hacks: Full Orbit entry (Dec 2026).

#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error,
    token::TokenClient,
    Address, Env, Vec,
};

/// Ledgers in ~24h (ledger closes roughly every 5s).
const DAY_IN_LEDGERS: u32 = 17280;
/// Maximum allowlisted recipients.
const MAX_ALLOWLIST: u32 = 32;
/// TTL extension: bump when remaining TTL drops below 30 days, extend to 120.
const BUMP_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const BUMP_TO: u32 = 120 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Owner,
    Agent,
    Token,
    PerTxCap,
    DailyCap,
    Paused,
    Allowlist,
    SpendLog,
}

/// One entry in the rolling spend log.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendEntry {
    pub ledger: u32,
    pub amount: i128,
}

/// Public snapshot of the vault configuration.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultState {
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    pub per_tx_cap: i128,
    pub daily_cap: i128,
    pub paused: bool,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VaultError {
    NotInitialized = 1,
    InvalidAmount = 2,
    InvalidCaps = 3,
    OverPerTxCap = 4,
    OverDailyCap = 5,
    NotAllowlisted = 6,
    Paused = 7,
    AllowlistFull = 8,
    AlreadyAllowlisted = 9,
    NotInAllowlist = 10,
    InsufficientBalance = 11,
}

#[contractevent]
pub struct Spend {
    #[topic]
    pub to: Address,
    pub amount: i128,
    pub window_total: i128,
}

#[contractevent]
pub struct Deposit {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
pub struct CapsUpdated {
    pub per_tx_cap: i128,
    pub daily_cap: i128,
}

#[contractevent]
pub struct PauseChanged {
    pub paused: bool,
}

#[contract]
pub struct AgentVault;

// ---- storage helpers -------------------------------------------------------

fn get_owner(env: &Env) -> Result<Address, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::Owner)
        .ok_or(VaultError::NotInitialized)
}

fn get_agent(env: &Env) -> Result<Address, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::Agent)
        .ok_or(VaultError::NotInitialized)
}

fn get_token(env: &Env) -> Result<Address, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::Token)
        .ok_or(VaultError::NotInitialized)
}

fn get_per_tx_cap(env: &Env) -> Result<i128, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::PerTxCap)
        .ok_or(VaultError::NotInitialized)
}

fn get_daily_cap(env: &Env) -> Result<i128, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::DailyCap)
        .ok_or(VaultError::NotInitialized)
}

fn is_paused(env: &Env) -> Result<bool, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::Paused)
        .ok_or(VaultError::NotInitialized)
}

fn get_allowlist(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::Allowlist)
        .unwrap_or(Vec::new(env))
}

fn require_owner(env: &Env) -> Result<Address, VaultError> {
    let owner = get_owner(env)?;
    owner.require_auth();
    Ok(owner)
}

fn bump_instance_ttl(env: &Env) {
    env.storage().instance().extend_ttl(BUMP_THRESHOLD, BUMP_TO);
}

/// Rolling-window spend: pruned log (entries inside the last 24h) + their sum.
fn window_spend(env: &Env, now: u32) -> (Vec<SpendEntry>, i128) {
    let log: Vec<SpendEntry> = env
        .storage()
        .persistent()
        .get(&DataKey::SpendLog)
        .unwrap_or(Vec::new(env));
    let mut kept = Vec::new(env);
    let mut total: i128 = 0;
    for entry in log.iter() {
        if entry.ledger.saturating_add(DAY_IN_LEDGERS) > now {
            kept.push_back(entry.clone());
            total += entry.amount;
        }
    }
    (kept, total)
}

#[contractimpl]
impl AgentVault {
    pub fn __constructor(
        env: Env,
        owner: Address,
        agent: Address,
        token: Address,
        per_tx_cap: i128,
        daily_cap: i128,
    ) {
        if per_tx_cap <= 0 || daily_cap < per_tx_cap {
            panic_with_error!(&env, VaultError::InvalidCaps);
        }
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::Agent, &agent);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage()
            .instance()
            .set(&DataKey::PerTxCap, &per_tx_cap);
        env.storage()
            .instance()
            .set(&DataKey::DailyCap, &daily_cap);
        env.storage().instance().set(&DataKey::Paused, &false);
        env.storage()
            .instance()
            .set(&DataKey::Allowlist, &Vec::<Address>::new(&env));
    }

    /// Owner funds the vault: pulls `amount` of the vault token from the
    /// owner into the contract. (A plain transfer to the contract address
    /// also works; this is the explicit path.)
    pub fn deposit(env: Env, amount: i128) -> Result<(), VaultError> {
        let owner = require_owner(&env)?;
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let token_addr = get_token(&env)?;
        let token = TokenClient::new(&env, &token_addr);
        token.transfer(&owner, &env.current_contract_address(), &amount);
        bump_instance_ttl(&env);
        Deposit { from: owner, amount }.publish(&env);
        Ok(())
    }

    /// Owner rotates the agent key (e.g. after a leak).
    pub fn set_agent(env: Env, new_agent: Address) -> Result<(), VaultError> {
        require_owner(&env)?;
        env.storage().instance().set(&DataKey::Agent, &new_agent);
        bump_instance_ttl(&env);
        Ok(())
    }

    /// Owner changes the spending caps. Daily cap must cover a single
    /// transaction.
    pub fn set_caps(
        env: Env,
        per_tx_cap: i128,
        daily_cap: i128,
    ) -> Result<(), VaultError> {
        require_owner(&env)?;
        if per_tx_cap <= 0 || daily_cap < per_tx_cap {
            return Err(VaultError::InvalidCaps);
        }
        env.storage()
            .instance()
            .set(&DataKey::PerTxCap, &per_tx_cap);
        env.storage()
            .instance()
            .set(&DataKey::DailyCap, &daily_cap);
        bump_instance_ttl(&env);
        CapsUpdated {
            per_tx_cap,
            daily_cap,
        }
        .publish(&env);
        Ok(())
    }

    /// Owner allowlists a recipient (max 32).
    pub fn add_recipient(env: Env, addr: Address) -> Result<(), VaultError> {
        require_owner(&env)?;
        let mut list = get_allowlist(&env);
        if list.len() >= MAX_ALLOWLIST {
            return Err(VaultError::AllowlistFull);
        }
        if list.contains(&addr) {
            return Err(VaultError::AlreadyAllowlisted);
        }
        list.push_back(addr);
        env.storage().instance().set(&DataKey::Allowlist, &list);
        bump_instance_ttl(&env);
        Ok(())
    }

    /// Owner removes a recipient from the allowlist.
    pub fn remove_recipient(env: Env, addr: Address) -> Result<(), VaultError> {
        require_owner(&env)?;
        let list = get_allowlist(&env);
        let mut idx: Option<u32> = None;
        for i in 0..list.len() {
            if list.get(i).unwrap() == addr {
                idx = Some(i);
                break;
            }
        }
        let idx = idx.ok_or(VaultError::NotInAllowlist)?;
        let mut list = list;
        list.remove(idx);
        env.storage().instance().set(&DataKey::Allowlist, &list);
        bump_instance_ttl(&env);
        Ok(())
    }

    /// Agent spends within policy. Checks, in order: not paused, recipient
    /// allowlisted, amount valid and within the per-transaction cap, rolling
    /// 24h spend within the daily cap. Any failure reverts the transaction.
    pub fn spend(env: Env, to: Address, amount: i128) -> Result<(), VaultError> {
        let agent = get_agent(&env)?;
        agent.require_auth();
        if is_paused(&env)? {
            return Err(VaultError::Paused);
        }
        let allowlist = get_allowlist(&env);
        if !allowlist.contains(&to) {
            return Err(VaultError::NotAllowlisted);
        }
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let per_tx_cap = get_per_tx_cap(&env)?;
        if amount > per_tx_cap {
            return Err(VaultError::OverPerTxCap);
        }
        let daily_cap = get_daily_cap(&env)?;
        let now = env.ledger().sequence();
        let (mut kept, total) = window_spend(&env, now);
        let new_total = total.checked_add(amount).ok_or(VaultError::OverDailyCap)?;
        if new_total > daily_cap {
            return Err(VaultError::OverDailyCap);
        }
        let token_addr = get_token(&env)?;
        let token = TokenClient::new(&env, &token_addr);
        token.transfer(&env.current_contract_address(), &to, &amount);
        kept.push_back(SpendEntry {
            ledger: now,
            amount,
        });
        env.storage().persistent().set(&DataKey::SpendLog, &kept);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::SpendLog, BUMP_THRESHOLD, BUMP_TO);
        bump_instance_ttl(&env);
        Spend {
            to,
            amount,
            window_total: new_total,
        }
        .publish(&env);
        Ok(())
    }

    /// Owner kill-switch: pause all agent spending.
    pub fn pause(env: Env) -> Result<(), VaultError> {
        require_owner(&env)?;
        env.storage().instance().set(&DataKey::Paused, &true);
        bump_instance_ttl(&env);
        PauseChanged { paused: true }.publish(&env);
        Ok(())
    }

    /// Owner resumes agent spending.
    pub fn unpause(env: Env) -> Result<(), VaultError> {
        require_owner(&env)?;
        env.storage().instance().set(&DataKey::Paused, &false);
        bump_instance_ttl(&env);
        PauseChanged { paused: false }.publish(&env);
        Ok(())
    }

    /// Owner emergency recovery of vault funds.
    pub fn withdraw(env: Env, amount: i128) -> Result<(), VaultError> {
        let owner = require_owner(&env)?;
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let token_addr = get_token(&env)?;
        let token = TokenClient::new(&env, &token_addr);
        let balance = token.balance(&env.current_contract_address());
        if amount > balance {
            return Err(VaultError::InsufficientBalance);
        }
        token.transfer(&env.current_contract_address(), &owner, &amount);
        bump_instance_ttl(&env);
        Ok(())
    }

    // ---- views -------------------------------------------------------------

    pub fn get_state(env: Env) -> Result<VaultState, VaultError> {
        Ok(VaultState {
            owner: get_owner(&env)?,
            agent: get_agent(&env)?,
            token: get_token(&env)?,
            per_tx_cap: get_per_tx_cap(&env)?,
            daily_cap: get_daily_cap(&env)?,
            paused: is_paused(&env)?,
        })
    }

    pub fn get_allowlist(env: Env) -> Vec<Address> {
        get_allowlist(&env)
    }

    /// Amount spent inside the rolling 24h window (stroops for XLM).
    pub fn get_spent_window(env: Env) -> i128 {
        let now = env.ledger().sequence();
        let (_, total) = window_spend(&env, now);
        total
    }

    /// Vault token balance.
    pub fn get_balance(env: Env) -> Result<i128, VaultError> {
        let token_addr = get_token(&env)?;
        let token = TokenClient::new(&env, &token_addr);
        Ok(token.balance(&env.current_contract_address()))
    }
}

mod test;
