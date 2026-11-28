//! Şeffaf Apartman program tests.
//! Each test exercises one rule or attack scenario from the design.

mod common;

use anchor_lang::{
    prelude::Pubkey,
    solana_program::instruction::{AccountMeta, Instruction},
};
use common::*;
use seffaf_apartman::state::{Apartment, ProposalKind, ProposalStatus};
use solana_keypair::Keypair;
use solana_signer::Signer;

// =====================================================================
// 1. Demo scenario (exactly the flow shown in the pitch)
// =====================================================================

#[test]
fn demo_scenario_end_to_end() {
    // A 5-flat apartment is created and locked.
    let mut env = TestEnv::setup(5);
    assert!(env.apartment_state().setup_locked);

    // Each flat pays 1,000 tTRY -> 5,000 tTRY in the vault.
    env.pay_all(1000 * TL);
    assert_eq!(env.vault_balance(), 5000 * TL);

    // The manager proposes paying 1,200 tTRY to the elevator maintenance company.
    let supplier = Keypair::new();
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    let proposal = env.propose_payment(supplier.pubkey(), 1200 * TL);

    // 2/5 approvals: no money moves.
    env.votes(&proposal, &[1, 2], true);
    let anyone = env.resident(5);
    expect_err(
        env.execute(&anyone, &proposal, Some(supplier_token), None),
        "ThresholdNotReached",
    );
    assert_eq!(env.vault_balance(), 5000 * TL);

    // 3/5 approvals: the money goes to the company.
    env.votes(&proposal, &[3], true);
    expect_ok(env.execute(&anyone, &proposal, Some(supplier_token), None));
    assert_eq!(env.vault_balance(), 3800 * TL);
    assert_eq!(env.token_balance(&supplier_token), 1200 * TL);
    assert_eq!(env.proposal_state(&proposal).status, ProposalStatus::Executed);

    // The same proposal cannot be paid twice.
    expect_err(
        env.execute(&anyone, &proposal, Some(supplier_token), None),
        "ProposalNotActive",
    );
    assert_eq!(env.vault_balance(), 3800 * TL);
}

// =====================================================================
// 2. Majority threshold: the denominator is the TOTAL number of flats
// =====================================================================

fn threshold_for(total_flats: u16) -> u16 {
    Apartment {
        creator: Pubkey::default(),
        manager: Pubkey::default(),
        mint: Pubkey::default(),
        vault: Pubkey::default(),
        name: String::new(),
        total_flats,
        registered_flats: 0,
        monthly_dues: 0,
        voting_period: 0,
        setup_locked: false,
        proposal_count: 0,
        bump: 0,
    }
    .approval_threshold()
}

#[test]
fn threshold_is_more_than_half() {
    assert_eq!(threshold_for(1), 1);
    assert_eq!(threshold_for(2), 2);
    assert_eq!(threshold_for(3), 2);
    assert_eq!(threshold_for(4), 3);
    assert_eq!(threshold_for(5), 3);
    assert_eq!(threshold_for(10), 6);
    assert_eq!(threshold_for(11), 6);
}

#[test]
fn two_yes_of_four_flats_is_not_enough() {
    let mut env = TestEnv::setup(4);
    env.pay_all(1000 * TL);
    let supplier = Keypair::new();
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    let proposal = env.propose_payment(supplier.pubkey(), 500 * TL);

    // Exactly half (2/4) is not enough.
    env.votes(&proposal, &[1, 2], true);
    let anyone = env.resident(4);
    expect_err(
        env.execute(&anyone, &proposal, Some(supplier_token), None),
        "ThresholdNotReached",
    );

    // 3/4 is enough.
    env.votes(&proposal, &[3], true);
    expect_ok(env.execute(&anyone, &proposal, Some(supplier_token), None));
    assert_eq!(env.token_balance(&supplier_token), 500 * TL);
}

#[test]
fn rejected_proposal_cannot_be_paid() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let supplier = Keypair::new();
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    let proposal = env.propose_payment(supplier.pubkey(), 1000 * TL);

    env.votes(&proposal, &[1, 2, 3], false);
    env.votes(&proposal, &[4], true);
    let anyone = env.resident(5);
    expect_err(
        env.execute(&anyone, &proposal, Some(supplier_token), None),
        "ThresholdNotReached",
    );
    assert_eq!(env.vault_balance(), 5000 * TL);
}

// =====================================================================
// 3. Fake flat attack
// =====================================================================

#[test]
fn fake_flat_cannot_be_registered() {
    let mut env = TestEnv::new(5);
    let manager = env.manager.insecure_clone();
    let fake = Keypair::new().pubkey();

    // A flat number above the total (flat 6) is rejected.
    expect_err(env.register_flat(&manager, 6, fake), "InvalidFlatNumber");
    // Flat number 0 is rejected.
    expect_err(env.register_flat(&manager, 0, fake), "InvalidFlatNumber");

    // The same flat cannot be registered twice.
    let owner1 = env.resident(1).pubkey();
    expect_ok(env.register_flat(&manager, 1, owner1));
    expect_err(env.register_flat(&manager, 1, fake), "already in use");

    // Setup cannot be locked before all flats are registered.
    expect_err(env.finalize(&manager), "FlatsNotAllRegistered");

    // The remaining flats are registered and setup is locked.
    for n in 2..=5 {
        let owner = env.resident(n).pubkey();
        expect_ok(env.register_flat(&manager, n, owner));
    }
    expect_ok(env.finalize(&manager));

    // After the lock no flat can be registered (the lock is checked first).
    expect_err(env.register_flat(&manager, 6, fake), "SetupLocked");
    expect_err(env.register_flat(&manager, 3, fake), "already in use");
    assert_eq!(env.flat_state(3).owner, env.resident(3).pubkey());

    // Setup cannot be locked twice (already locked).
    expect_err(env.finalize(&manager), "SetupLocked");

    let state = env.apartment_state();
    assert_eq!(state.total_flats, 5);
    assert_eq!(state.registered_flats, 5);
}

#[test]
fn only_manager_registers_flats() {
    let mut env = TestEnv::new(3);
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), 10 * LAMPORTS).unwrap();
    expect_err(
        env.register_flat(&stranger, 1, stranger.pubkey()),
        "NotManager",
    );
    expect_err(env.finalize(&stranger), "NotManager");
}

// =====================================================================
// 4. The manager cannot withdraw from the vault alone
// =====================================================================

#[test]
fn manager_cannot_withdraw_from_vault_directly() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let manager = env.manager.insecure_clone();
    let manager_token = env.create_token_account(&manager.pubkey(), 0);

    // The manager tries a direct SPL token transfer from the vault to their own account.
    let amount: u64 = 5000 * TL;
    let mut data = vec![3u8]; // SPL Token "Transfer" instruction
    data.extend_from_slice(&amount.to_le_bytes());
    let steal = Instruction {
        program_id: token_program(),
        accounts: vec![
            AccountMeta::new(env.vault, false),
            AccountMeta::new(manager_token, false),
            AccountMeta::new_readonly(manager.pubkey(), true),
        ],
        data,
    };
    let res = send(&mut env.svm, &[steal], &[&manager]);
    assert!(res.is_err(), "Yonetici kasadan para cekebildi!");

    // Neither the vault nor the manager's account changed.
    assert_eq!(env.vault_balance(), 5000 * TL);
    assert_eq!(env.token_balance(&manager_token), 0);
}

// =====================================================================
// 5. Payment proposal rules
// =====================================================================

#[test]
fn only_manager_opens_payment_proposals() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let resident = env.resident(1);
    let (_, res) = env.create_proposal(
        &resident,
        ProposalKind::Payment { recipient: resident.pubkey(), amount: 100 * TL },
        RECEIPT,
        Some(1),
    );
    expect_err(res, "NotManager");
}

#[test]
fn payment_proposal_without_receipt_is_rejected() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let manager = env.manager.insecure_clone();
    let (_, res) = env.create_proposal(
        &manager,
        ProposalKind::Payment { recipient: Keypair::new().pubkey(), amount: 100 * TL },
        [0u8; 32],
        None,
    );
    expect_err(res, "ReceiptRequired");
}

#[test]
fn cannot_propose_more_than_vault_balance() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let manager = env.manager.insecure_clone();
    let (_, res) = env.create_proposal(
        &manager,
        ProposalKind::Payment { recipient: Keypair::new().pubkey(), amount: 5001 * TL },
        RECEIPT,
        None,
    );
    expect_err(res, "InsufficientVaultBalance");
}

#[test]
fn cannot_propose_zero_amount_payment() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let manager = env.manager.insecure_clone();
    let (_, res) = env.create_proposal(
        &manager,
        ProposalKind::Payment { recipient: Keypair::new().pubkey(), amount: 0 },
        RECEIPT,
        None,
    );
    expect_err(res, "InvalidAmount");
}

#[test]
fn no_proposals_before_setup_is_locked() {
    let mut env = TestEnv::new(5);
    env.register_all();
    let manager = env.manager.insecure_clone();
    let (_, res) = env.create_proposal(
        &manager,
        ProposalKind::ChangeManager { new_manager: Keypair::new().pubkey() },
        [0u8; 32],
        None,
    );
    expect_err(res, "SetupNotLocked");
}

#[test]
fn money_only_goes_to_proposed_recipient() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let supplier = Keypair::new();
    let proposal = env.propose_payment(supplier.pubkey(), 1000 * TL);
    env.votes(&proposal, &[1, 2, 3], true);

    // After approval, the manager tries to redirect the money to their own account.
    let manager = env.manager.insecure_clone();
    let manager_token = env.create_token_account(&manager.pubkey(), 0);
    expect_err(
        env.execute(&manager, &proposal, Some(manager_token), None),
        "RecipientMismatch",
    );
    assert_eq!(env.vault_balance(), 5000 * TL);

    // Payment goes through with the correct recipient.
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    expect_ok(env.execute(&manager, &proposal, Some(supplier_token), None));
    assert_eq!(env.token_balance(&supplier_token), 1000 * TL);
}

#[test]
fn payment_fails_if_vault_is_short_at_execution() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let a = Keypair::new();
    let b = Keypair::new();
    let a_token = env.create_token_account(&a.pubkey(), 0);
    let b_token = env.create_token_account(&b.pubkey(), 0);

    // When the two proposals are opened, each fits in the vault (5,000).
    let p1 = env.propose_payment(a.pubkey(), 3000 * TL);
    let p2 = env.propose_payment(b.pubkey(), 3000 * TL);
    env.votes(&p1, &[1, 2, 3], true);
    env.votes(&p2, &[1, 2, 3], true);

    let anyone = env.resident(4);
    expect_ok(env.execute(&anyone, &p1, Some(a_token), None));
    // At the second payout only 2,000 is left: the payment is rejected.
    expect_err(
        env.execute(&anyone, &p2, Some(b_token), None),
        "InsufficientVaultBalance",
    );
    assert_eq!(env.vault_balance(), 2000 * TL);
}

// =====================================================================
// 6. Voting rules
// =====================================================================

#[test]
fn same_flat_cannot_vote_twice() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let proposal = env.propose_payment(Keypair::new().pubkey(), 100 * TL);

    let r1 = env.resident(1);
    expect_ok(env.vote(&r1, &proposal, 1, true));
    expect_err(env.vote(&r1, &proposal, 1, true), "already in use");
    expect_err(env.vote(&r1, &proposal, 1, false), "already in use");
    assert_eq!(env.proposal_state(&proposal).yes_votes, 1);
    assert_eq!(env.proposal_state(&proposal).no_votes, 0);
}

#[test]
fn cannot_vote_for_someone_elses_flat() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let proposal = env.propose_payment(Keypair::new().pubkey(), 100 * TL);

    // The owner of flat 1 tries to vote on behalf of flat 2.
    let r1 = env.resident(1);
    expect_err(env.vote(&r1, &proposal, 2, true), "NotFlatOwner");

    // The manager (not a flat owner) cannot vote.
    let manager = env.manager.insecure_clone();
    expect_err(env.vote(&manager, &proposal, 3, true), "NotFlatOwner");
    assert_eq!(env.proposal_state(&proposal).yes_votes, 0);
}

#[test]
fn flat_with_unpaid_dues_can_still_vote() {
    let mut env = TestEnv::setup(3);
    let r1 = env.resident(1);
    expect_ok(env.pay_dues(&r1, 1, 3000 * TL));
    let proposal = env.propose_payment(Keypair::new().pubkey(), 100 * TL);

    // Flat 2 never paid dues, but voting rights come from ownership.
    let r2 = env.resident(2);
    expect_ok(env.vote(&r2, &proposal, 2, true));
}

// =====================================================================
// 7. Deadlines and cancellation
// =====================================================================

#[test]
fn expired_proposal_rejects_votes_and_can_be_closed() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let proposal = env.propose_payment(Keypair::new().pubkey(), 100 * TL);
    env.votes(&proposal, &[1], true);

    // Before the deadline, someone who did not open the proposal cannot close it.
    let r2 = env.resident(2);
    expect_err(env.cancel(&r2, &proposal), "CannotCancel");

    // The deadline passes.
    env.warp(VOTING_PERIOD + 1);
    expect_err(env.vote(&r2, &proposal, 2, true), "VotingClosed");

    // Anyone can close an expired proposal that did not reach the threshold.
    expect_ok(env.cancel(&r2, &proposal));
    assert_eq!(env.proposal_state(&proposal).status, ProposalStatus::Cancelled);

    // A closed proposal cannot be executed.
    let token = env.create_token_account(&r2.pubkey(), 0);
    expect_err(env.execute(&r2, &proposal, Some(token), None), "ProposalNotActive");
}

#[test]
fn proposer_can_withdraw_proposal() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let proposal = env.propose_payment(Keypair::new().pubkey(), 100 * TL);
    let manager = env.manager.insecure_clone();
    expect_ok(env.cancel(&manager, &proposal));
    assert_eq!(env.proposal_state(&proposal).status, ProposalStatus::Cancelled);

    let r1 = env.resident(1);
    expect_err(env.vote(&r1, &proposal, 1, true), "ProposalNotActive");
}

// =====================================================================
// 8. Wallet and manager changes only by vote
// =====================================================================

#[test]
fn wallet_change_requires_vote() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);

    // The owner of flat 2 lost their phone; the owner of flat 1 proposes the change.
    let new_wallet = Keypair::new();
    env.svm.airdrop(&new_wallet.pubkey(), 10 * LAMPORTS).unwrap();
    let r1 = env.resident(1);
    let (proposal, res) = env.create_proposal(
        &r1,
        ProposalKind::ChangeWallet { flat_no: 2, new_owner: new_wallet.pubkey() },
        [0u8; 32],
        Some(1),
    );
    expect_ok(res);
    env.votes(&proposal, &[1, 3, 4], true);

    // It cannot be executed without the target flat account.
    expect_err(env.execute(&r1, &proposal, None, None), "MissingAccount");
    // It cannot be executed with the wrong flat account.
    expect_err(env.execute(&r1, &proposal, None, Some(3)), "AccountMismatch");
    expect_ok(env.execute(&r1, &proposal, None, Some(2)));
    assert_eq!(env.flat_state(2).owner, new_wallet.pubkey());

    // On a new proposal the old wallet can no longer vote; the new one can.
    let p2 = env.propose_payment(Keypair::new().pubkey(), 100 * TL);
    let old = env.resident(2);
    expect_err(env.vote(&old, &p2, 2, true), "NotFlatOwner");
    expect_ok(env.vote(&new_wallet, &p2, 2, true));
}

#[test]
fn non_owner_cannot_propose_changes() {
    let mut env = TestEnv::setup(5);
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), 10 * LAMPORTS).unwrap();
    let (_, res) = env.create_proposal(
        &stranger,
        ProposalKind::ChangeManager { new_manager: stranger.pubkey() },
        [0u8; 32],
        None,
    );
    expect_err(res, "NotAuthorized");

    // Pointing at someone else's flat account does not work either.
    let (_, res) = env.create_proposal(
        &stranger,
        ProposalKind::ChangeManager { new_manager: stranger.pubkey() },
        [0u8; 32],
        Some(1),
    );
    expect_err(res, "NotAuthorized");
}

#[test]
fn manager_change_requires_vote() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let new_manager = Keypair::new();
    env.svm.airdrop(&new_manager.pubkey(), 10 * LAMPORTS).unwrap();

    let r1 = env.resident(1);
    let (proposal, res) = env.create_proposal(
        &r1,
        ProposalKind::ChangeManager { new_manager: new_manager.pubkey() },
        [0u8; 32],
        Some(1),
    );
    expect_ok(res);
    env.votes(&proposal, &[1, 2, 3], true);
    expect_ok(env.execute(&r1, &proposal, None, None));
    assert_eq!(env.apartment_state().manager, new_manager.pubkey());

    // The old manager can no longer propose payments; the new one can.
    let old_manager = env.manager.insecure_clone();
    let (_, res) = env.create_proposal(
        &old_manager,
        ProposalKind::Payment { recipient: old_manager.pubkey(), amount: 100 * TL },
        RECEIPT,
        None,
    );
    expect_err(res, "NotManager");

    let (_, res) = env.create_proposal(
        &new_manager,
        ProposalKind::Payment { recipient: Keypair::new().pubkey(), amount: 100 * TL },
        RECEIPT,
        None,
    );
    expect_ok(res);
}

// =====================================================================
// 9. Dues bookkeeping
// =====================================================================

#[test]
fn dues_payment_is_recorded_on_flat() {
    let mut env = TestEnv::setup(3);
    let r1 = env.resident(1);
    expect_ok(env.pay_dues(&r1, 1, 1000 * TL));
    expect_ok(env.pay_dues(&r1, 1, 500 * TL));
    assert_eq!(env.flat_state(1).total_paid, 1500 * TL);
    assert_eq!(env.flat_state(2).total_paid, 0);
    assert_eq!(env.vault_balance(), 1500 * TL);

    // Someone else (e.g. a landlord) can pay on behalf of flat 2.
    let landlord = Keypair::new();
    env.svm.airdrop(&landlord.pubkey(), 10 * LAMPORTS).unwrap();
    expect_ok(env.pay_dues(&landlord, 2, 1000 * TL));
    assert_eq!(env.flat_state(2).total_paid, 1000 * TL);

    // A zero-amount payment is rejected.
    expect_err(env.pay_dues(&r1, 1, 0), "InvalidAmount");
}
