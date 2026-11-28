//! Building isolation, concurrent proposals and larger buildings (see README, "Security tests").

mod common;

use anchor_lang::{
    prelude::Pubkey,
    solana_program::{instruction::Instruction, system_program},
    InstructionData, ToAccountMetas,
};
use common::*;
use seffaf_apartman::{
    constants::*,
    state::{ProposalKind, ProposalStatus},
};
use solana_keypair::Keypair;
use solana_signer::Signer;

/// A second, independent building in the same runtime (same program, same token mint).
struct Building {
    manager: Keypair,
    apartment: Pubkey,
    vault: Pubkey,
    residents: Vec<Keypair>,
}

impl Building {
    fn flat_pda(&self, program_id: &Pubkey, flat_no: u16) -> Pubkey {
        Pubkey::find_program_address(&[FLAT_SEED, self.apartment.as_ref(), &flat_no.to_le_bytes()], program_id).0
    }
}

fn second_building(env: &mut TestEnv, flats: u16) -> Building {
    let program_id = env.program_id;
    let manager = Keypair::new();
    env.svm.airdrop(&manager.pubkey(), 100 * LAMPORTS).unwrap();
    let (apartment, _) = Pubkey::find_program_address(&[APARTMENT_SEED, manager.pubkey().as_ref()], &program_id);
    let (vault, _) = Pubkey::find_program_address(&[VAULT_SEED, apartment.as_ref()], &program_id);

    let init = Instruction::new_with_bytes(
        program_id,
        &seffaf_apartman::instruction::InitApartment {
            name: "Other Building".to_string(),
            total_flats: flats,
            monthly_dues: 1000 * TL,
            voting_period: VOTING_PERIOD,
        }
        .data(),
        seffaf_apartman::accounts::InitApartment {
            creator: manager.pubkey(),
            apartment,
            mint: env.mint,
            vault,
            token_program: token_program(),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    expect_ok(send(&mut env.svm, &[init], &[&manager]));

    let building = Building { manager, apartment, vault, residents: (0..flats).map(|_| Keypair::new()).collect() };
    for (i, r) in building.residents.iter().enumerate() {
        env.svm.airdrop(&r.pubkey(), 10 * LAMPORTS).unwrap();
        let flat_no = i as u16 + 1;
        let ix = Instruction::new_with_bytes(
            program_id,
            &seffaf_apartman::instruction::RegisterFlat { flat_no, owner: r.pubkey() }.data(),
            seffaf_apartman::accounts::RegisterFlat {
                manager: building.manager.pubkey(),
                apartment,
                flat: building.flat_pda(&program_id, flat_no),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        expect_ok(send(&mut env.svm, &[ix], &[&building.manager]));
    }
    let lock = Instruction::new_with_bytes(
        program_id,
        &seffaf_apartman::instruction::FinalizeSetup {}.data(),
        seffaf_apartman::accounts::FinalizeSetup { manager: building.manager.pubkey(), apartment }.to_account_metas(None),
    );
    expect_ok(send(&mut env.svm, &[lock], &[&building.manager]));
    building
}

// =====================================================================
// Building isolation
// =====================================================================

/// A resident of building B can't vote on building A's proposal, not even by pairing A's
/// apartment with B's flat account.
#[test]
fn resident_of_another_building_cannot_vote() {
    let mut env = TestEnv::setup(6);
    env.pay_all(1000 * TL);
    let other = second_building(&mut env, 6);
    let proposal = env.propose_payment(Keypair::new().pubkey(), 500 * TL);

    let outsider = other.residents[0].insecure_clone();
    let program_id = env.program_id;
    let vote_record = env.vote_pda(&proposal, 1);
    let voter = outsider.pubkey();
    let vote = move |apartment: Pubkey, flat: Pubkey| {
        Instruction::new_with_bytes(
            program_id,
            &seffaf_apartman::instruction::CastVote { approve: true }.data(),
            seffaf_apartman::accounts::CastVote {
                voter,
                apartment,
                proposal,
                flat,
                vote_record,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    };
    let other_flat = other.flat_pda(&program_id, 1);

    // A's apartment + B's flat: the flat doesn't belong to this building.
    let ix = vote(env.apartment, other_flat);
    expect_err(send(&mut env.svm, &[ix], &[&outsider]), "AccountMismatch");
    // B's apartment + A's proposal: the proposal doesn't belong to that building.
    let ix = vote(other.apartment, other_flat);
    expect_err(send(&mut env.svm, &[ix], &[&outsider]), "AccountMismatch");

    assert_eq!(env.proposal_state(&proposal).yes_votes, 0);
}

/// Building A's manager can't open a payment proposal in building B, and an approved proposal of
/// building A can't be paid out of building B's vault.
#[test]
fn manager_cannot_reach_another_buildings_vault() {
    let mut env = TestEnv::setup(6);
    env.pay_all(1000 * TL);
    let other = second_building(&mut env, 6);
    // Fund building B's vault: its flats pay their dues.
    for (i, r) in other.residents.iter().enumerate() {
        let payer_token = env.create_token_account(&r.pubkey(), 1000 * TL);
        let ix = Instruction::new_with_bytes(
            env.program_id,
            &seffaf_apartman::instruction::PayDues { amount: 1000 * TL }.data(),
            seffaf_apartman::accounts::PayDues {
                payer: r.pubkey(),
                apartment: other.apartment,
                flat: other.flat_pda(&env.program_id, i as u16 + 1),
                mint: env.mint,
                payer_token,
                vault: other.vault,
                token_program: token_program(),
            }
            .to_account_metas(None),
        );
        expect_ok(send(&mut env.svm, &[ix], &[r]));
    }
    assert_eq!(env.token_balance(&other.vault), 6000 * TL);

    // 1. A's manager proposes a payment in B.
    let manager_a = env.manager.insecure_clone();
    let other_count = 0u64;
    let (other_proposal, _) = Pubkey::find_program_address(
        &[PROPOSAL_SEED, other.apartment.as_ref(), &other_count.to_le_bytes()],
        &env.program_id,
    );
    let ix = Instruction::new_with_bytes(
        env.program_id,
        &seffaf_apartman::instruction::CreateProposal {
            kind: ProposalKind::Payment { recipient: manager_a.pubkey(), amount: 1000 * TL },
            receipt_hash: RECEIPT,
            description: "Cross-building attempt".to_string(),
        }
        .data(),
        seffaf_apartman::accounts::CreateProposal {
            proposer: manager_a.pubkey(),
            apartment: other.apartment,
            proposal: other_proposal,
            vault: other.vault,
            proposer_flat: None,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    expect_err(send(&mut env.svm, &[ix], &[&manager_a]), "NotManager");

    // 2. A's proposal reaches 4/6 in A, then someone tries to pay it from B's vault.
    let supplier = Keypair::new();
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    let proposal = env.propose_payment(supplier.pubkey(), 1000 * TL);
    env.votes(&proposal, &[1, 2, 3, 4], true);
    let ix = Instruction::new_with_bytes(
        env.program_id,
        &seffaf_apartman::instruction::ExecuteProposal {}.data(),
        seffaf_apartman::accounts::ExecuteProposal {
            executor: manager_a.pubkey(),
            apartment: env.apartment,
            proposal,
            vault: Some(other.vault),
            mint: Some(env.mint),
            recipient_token: Some(supplier_token),
            target_flat: None,
            token_program: Some(token_program()),
        }
        .to_account_metas(None),
    );
    expect_err(send(&mut env.svm, &[ix], &[&manager_a]), "AccountMismatch");
    assert_eq!(env.token_balance(&other.vault), 6000 * TL);

    // With its own vault the approved payment goes through, and B is untouched.
    expect_ok(env.execute(&manager_a, &proposal, Some(supplier_token), None));
    assert_eq!(env.token_balance(&supplier_token), 1000 * TL);
    assert_eq!(env.token_balance(&other.vault), 6000 * TL);
}

// =====================================================================
// Concurrent proposals
// =====================================================================

/// Several open proposals at once: votes on one don't count for another, and each is paid only
/// with its own majority.
#[test]
fn concurrent_proposals_are_independent() {
    let mut env = TestEnv::setup(6);
    env.pay_all(1000 * TL);
    let manager = env.manager.insecure_clone();

    let mut proposals = Vec::new();
    for _ in 0..5 {
        let supplier = Keypair::new();
        let token = env.create_token_account(&supplier.pubkey(), 0);
        let p = env.propose_payment(supplier.pubkey(), 1000 * TL);
        proposals.push((p, token));
    }
    env.votes(&proposals[0].0, &[1, 2, 3, 4], true); // passes
    env.votes(&proposals[1].0, &[1, 2, 3], true); // one short
    env.votes(&proposals[2].0, &[3, 4, 5, 6], true); // passes
    env.votes(&proposals[3].0, &[1, 2, 3], false); // rejected
    env.votes(&proposals[4].0, &[5, 6], true); // two short

    assert_eq!(env.proposal_state(&proposals[1].0).yes_votes, 3);
    assert_eq!(env.proposal_state(&proposals[4].0).yes_votes, 2);

    for (i, (p, token)) in proposals.iter().enumerate() {
        let res = env.execute(&manager, p, Some(*token), None);
        if i == 0 || i == 2 {
            expect_ok(res);
            assert_eq!(env.token_balance(token), 1000 * TL);
            assert_eq!(env.proposal_state(p).status, ProposalStatus::Executed);
        } else {
            expect_err(res, "ThresholdNotReached");
            assert_eq!(env.token_balance(token), 0);
        }
    }
    assert_eq!(env.vault_balance(), 4000 * TL);
}

// =====================================================================
// Larger buildings
// =====================================================================

/// Exactly half of the flats can't pay; one more vote pays. Also checks dues bookkeeping at scale.
fn majority_rule_holds_for(flats: u16) {
    let mut env = TestEnv::setup(flats);
    env.pay_all(100 * TL);
    assert_eq!(env.vault_balance(), flats as u64 * 100 * TL);
    let threshold = flats / 2 + 1;
    assert_eq!(env.apartment_state().approval_threshold(), threshold);

    let supplier = Keypair::new();
    let token = env.create_token_account(&supplier.pubkey(), 0);
    let proposal = env.propose_payment(supplier.pubkey(), 50 * TL);
    let manager = env.manager.insecure_clone();

    let short: Vec<u16> = (1..threshold).collect();
    env.votes(&proposal, &short, true);
    expect_err(env.execute(&manager, &proposal, Some(token), None), "ThresholdNotReached");

    env.votes(&proposal, &[threshold], true);
    expect_ok(env.execute(&manager, &proposal, Some(token), None));
    assert_eq!(env.token_balance(&token), 50 * TL);
    assert_eq!(env.flat_state(flats).total_paid, 100 * TL);
}

#[test]
fn building_with_20_flats() {
    majority_rule_holds_for(20);
}

#[test]
fn building_with_50_flats() {
    majority_rule_holds_for(50);
}

#[test]
fn building_with_100_flats() {
    majority_rule_holds_for(100);
}
