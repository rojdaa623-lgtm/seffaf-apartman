//! Attack scenarios added for the security review (see README, "Security tests").

mod common;

use common::*;
use seffaf_apartman::state::{ProposalKind, ProposalStatus};
use solana_keypair::Keypair;
use solana_signer::Signer;

/// The demo building has 6 flats: 3 approvals (exactly half) must not release money, 4 must.
#[test]
fn six_flats_need_four_approvals() {
    let mut env = TestEnv::setup(6);
    env.pay_all(1000 * TL);
    assert_eq!(env.apartment_state().approval_threshold(), 4);

    let supplier = Keypair::new();
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    let proposal = env.propose_payment(supplier.pubkey(), 1440 * TL);
    let manager = env.manager.insecure_clone();

    // 3 of 6: the manager cannot pay.
    env.votes(&proposal, &[1, 2, 3], true);
    expect_err(
        env.execute(&manager, &proposal, Some(supplier_token), None),
        "ThresholdNotReached",
    );
    assert_eq!(env.vault_balance(), 6000 * TL);
    assert_eq!(env.token_balance(&supplier_token), 0);

    // 4 of 6: paid to the supplier in the proposal.
    env.votes(&proposal, &[4], true);
    expect_ok(env.execute(&manager, &proposal, Some(supplier_token), None));
    assert_eq!(env.token_balance(&supplier_token), 1440 * TL);
    assert_eq!(env.vault_balance(), 4560 * TL);
}

/// A flat owner proposes to move ANOTHER flat to their own wallet. The program lets any flat owner
/// open the proposal, but it can't take effect without a majority, and the target flat keeps its
/// owner meanwhile.
#[test]
fn flat_owner_cannot_take_over_another_flat_alone() {
    let mut env = TestEnv::setup(6);
    let attacker = env.resident(2);
    let victim_owner = env.flat_state(3).owner;

    let (proposal, res) = env.create_proposal(
        &attacker,
        ProposalKind::ChangeWallet { flat_no: 3, new_owner: attacker.pubkey() },
        [0u8; 32],
        Some(2),
    );
    expect_ok(res);

    // The attacker approves their own proposal and tries to execute it: 1 of 4 is not enough.
    env.votes(&proposal, &[2], true);
    expect_err(env.execute(&attacker, &proposal, None, Some(3)), "ThresholdNotReached");
    assert_eq!(env.flat_state(3).owner, victim_owner);

    // The attacker can't vote in flat 3's place either.
    expect_err(env.vote(&attacker, &proposal, 3, false), "NotFlatOwner");

    // The other flats reject it: it can never be executed.
    env.votes(&proposal, &[3, 4, 5], false);
    expect_err(env.execute(&attacker, &proposal, None, Some(3)), "ThresholdNotReached");
    assert_eq!(env.flat_state(3).owner, victim_owner);
    assert_eq!(env.proposal_state(&proposal).status, ProposalStatus::Active);
}

/// KNOWN GAP, documented on purpose: the program does NOT block a second payment proposal with the
/// same receipt hash. The web app blocks it (and voters see "Duplicate receipt"), but a manager
/// using another client could open it; it would still need a majority vote to be paid.
/// Fix planned: a receipt PDA seeded by the hash / e-invoice ETTN (needs a program upgrade).
#[test]
fn known_gap_same_receipt_hash_is_not_blocked_on_chain() {
    let mut env = TestEnv::setup(6);
    env.pay_all(1000 * TL);
    let supplier = Keypair::new();
    let first = env.propose_payment(supplier.pubkey(), 500 * TL);
    let second = env.propose_payment(supplier.pubkey(), 500 * TL);
    assert_ne!(first, second);
    assert_eq!(env.proposal_state(&first).receipt_hash, env.proposal_state(&second).receipt_hash);

    // What still protects the vault: neither can be paid without 4 of 6 approvals.
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    let manager = env.manager.insecure_clone();
    expect_err(
        env.execute(&manager, &second, Some(supplier_token), None),
        "ThresholdNotReached",
    );
    assert_eq!(env.vault_balance(), 6000 * TL);
}
