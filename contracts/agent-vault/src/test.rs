//! Unit tests for the Agent Vault.
//! Covers the required cases (in-policy spend passes; over-cap, unknown
//! recipient, and non-agent caller all revert) plus pause, rolling daily cap,
//! withdraw, and allowlist guards. Uses a test Stellar Asset Contract as the
//! vault token (stands in for the native XLM SAC on testnet).

#![cfg(test)]
extern crate std;

use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal,
};

use crate::{AgentVault, AgentVaultClient, VaultError};

// 1 XLM = 10_000_000 stroops.
const ONE_XLM: i128 = 10_000_000;
const PER_TX_CAP: i128 = ONE_XLM; // 1 XLM per transaction
const DAILY_CAP: i128 = 5 * ONE_XLM; // 5 XLM per rolling 24h

/// Returns (env, contract_id, token_id, owner, agent, recipient).
/// Tests build their own client from the contract id.
fn setup() -> (Env, Address, Address, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let recipient = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let sac_client = StellarAssetClient::new(&env, &token_id);
    sac_client.mint(&owner, &1_000_000_000); // owner starts with 100 XLM
    let contract_id = env.register(
        AgentVault,
        (
            owner.clone(),
            agent.clone(),
            token_id.clone(),
            PER_TX_CAP,
            DAILY_CAP,
        ),
    );
    (env, contract_id, token_id, owner, agent, recipient)
}

/// Fund the vault with 100 XLM and allowlist the recipient.
/// Returns the token id.
fn funded(_env: &Env, client: &AgentVaultClient, recipient: &Address) -> Address {
    client.add_recipient(recipient);
    client.deposit(&1_000_000_000);
    client.get_state().token
}

#[test]
fn test_in_policy_spend_passes() {
    let (env, contract_id, _token, _owner, _agent, recipient) = setup();
    let client = AgentVaultClient::new(&env, &contract_id);
    let token_id = funded(&env, &client, &recipient);
    let token = TokenClient::new(&env, &token_id);

    client.spend(&recipient, &5_000_000); // 0.5 XLM, inside both caps

    assert_eq!(token.balance(&recipient), 5_000_000);
    assert_eq!(client.get_balance(), 1_000_000_000 - 5_000_000);
    assert_eq!(client.get_spent_window(), 5_000_000);
}

#[test]
fn test_over_per_tx_cap_reverts() {
    let (env, contract_id, _token, _owner, _agent, recipient) = setup();
    let client = AgentVaultClient::new(&env, &contract_id);
    let _ = funded(&env, &client, &recipient);

    // 2 XLM exceeds the 1 XLM per-transaction cap.
    assert_eq!(
        client.try_spend(&recipient, &20_000_000),
        Err(Ok(VaultError::OverPerTxCap))
    );
}

#[test]
fn test_unknown_recipient_reverts() {
    let (env, contract_id, _token, _owner, _agent, recipient) = setup();
    let client = AgentVaultClient::new(&env, &contract_id);
    let _ = funded(&env, &client, &recipient);
    let stranger = Address::generate(&env);

    assert_eq!(
        client.try_spend(&stranger, &1_000_000),
        Err(Ok(VaultError::NotAllowlisted))
    );
}

#[test]
fn test_non_agent_caller_reverts() {
    // No blanket auth mock: only a stranger's invocation of `spend` is
    // mocked, so the stored agent's require_auth() has no approval and the
    // call must fail.
    let env = Env::default();
    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let recipient = Address::generate(&env);
    let stranger = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let contract_id = env.register(
        AgentVault,
        (
            owner.clone(),
            agent.clone(),
            token_id.clone(),
            PER_TX_CAP,
            DAILY_CAP,
        ),
    );
    let client = AgentVaultClient::new(&env, &contract_id);
    env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "spend",
            args: (&recipient, &1_000_000i128).into_val(&env),
            sub_invokes: &[],
        },
    }]);

    assert!(client.try_spend(&recipient, &1_000_000).is_err());
}

#[test]
fn test_paused_spend_reverts() {
    let (env, contract_id, _token, _owner, _agent, recipient) = setup();
    let client = AgentVaultClient::new(&env, &contract_id);
    let _ = funded(&env, &client, &recipient);

    client.pause();
    assert_eq!(
        client.try_spend(&recipient, &1_000_000),
        Err(Ok(VaultError::Paused))
    );

    client.unpause();
    client.spend(&recipient, &1_000_000);
    assert_eq!(client.get_spent_window(), 1_000_000);
}

#[test]
fn test_daily_cap_blocks_after_five_spends() {
    let (env, contract_id, _token, _owner, _agent, recipient) = setup();
    let client = AgentVaultClient::new(&env, &contract_id);
    let _ = funded(&env, &client, &recipient);

    // Five 1-XLM spends exactly fill the 5 XLM daily cap.
    for _ in 0..5 {
        client.spend(&recipient, &ONE_XLM);
    }
    assert_eq!(client.get_spent_window(), DAILY_CAP);

    // One more spend, even small, exceeds the daily cap.
    assert_eq!(
        client.try_spend(&recipient, &1_000_000),
        Err(Ok(VaultError::OverDailyCap))
    );
}

#[test]
fn test_withdraw_by_owner() {
    let (env, contract_id, token_id, owner, _agent, recipient) = setup();
    let client = AgentVaultClient::new(&env, &contract_id);
    let _ = funded(&env, &client, &recipient);
    let token = TokenClient::new(&env, &token_id);

    client.withdraw(&10_000_000);
    assert_eq!(token.balance(&owner), 10_000_000);
    assert_eq!(client.get_balance(), 1_000_000_000 - 10_000_000);
}

#[test]
fn test_allowlist_guards() {
    let (env, contract_id, _token, _owner, _agent, recipient) = setup();
    let client = AgentVaultClient::new(&env, &contract_id);

    client.add_recipient(&recipient);
    assert_eq!(
        client.try_add_recipient(&recipient),
        Err(Ok(VaultError::AlreadyAllowlisted))
    );

    // Fill the allowlist to 32, then the 33rd must fail.
    for _ in 0..31 {
        client.add_recipient(&Address::generate(&env));
    }
    assert_eq!(client.get_allowlist().len(), 32);
    assert_eq!(
        client.try_add_recipient(&Address::generate(&env)),
        Err(Ok(VaultError::AllowlistFull))
    );

    // Removing a non-member fails; removing a member works.
    assert_eq!(
        client.try_remove_recipient(&Address::generate(&env)),
        Err(Ok(VaultError::NotInAllowlist))
    );
    client.remove_recipient(&recipient);
    assert_eq!(client.get_allowlist().len(), 31);
}

#[test]
fn test_zero_amount_reverts() {
    let (env, contract_id, _token, _owner, _agent, recipient) = setup();
    let client = AgentVaultClient::new(&env, &contract_id);
    let _ = funded(&env, &client, &recipient);

    assert_eq!(
        client.try_spend(&recipient, &0),
        Err(Ok(VaultError::InvalidAmount))
    );
    assert_eq!(
        client.try_deposit(&0),
        Err(Ok(VaultError::InvalidAmount))
    );
}

#[test]
fn test_set_caps_validation() {
    let (_env, contract_id, _token, _owner, _agent, _recipient) = setup();
    let env = &_env;
    let client = AgentVaultClient::new(env, &contract_id);

    // Daily cap below the per-transaction cap is invalid.
    assert_eq!(
        client.try_set_caps(&(5 * ONE_XLM), &ONE_XLM),
        Err(Ok(VaultError::InvalidCaps))
    );
    client.set_caps(&(2 * ONE_XLM), &(10 * ONE_XLM));
    assert_eq!(client.get_state().per_tx_cap, 2 * ONE_XLM);
    assert_eq!(client.get_state().daily_cap, 10 * ONE_XLM);
}
