//! Shared test helpers: an in-process Solana runtime (LiteSVM),
//! apartment setup, token accounts and sending transactions.
#![allow(dead_code)]

use anchor_lang::{
    prelude::{Clock, Pubkey},
    solana_program::{instruction::Instruction, system_program},
    AccountDeserialize, InstructionData, ToAccountMetas,
};
use litesvm::{types::TransactionResult, LiteSVM};
use solana_account::Account;
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

use seffaf_apartman::{
    constants::*,
    state::{Apartment, Flat, Proposal, ProposalKind},
};

pub const LAMPORTS: u64 = 1_000_000_000;
/// tTRY has 2 decimals: 1 tTRY = 100 kuruş (cents).
pub const DECIMALS: u8 = 2;
pub const TL: u64 = 100;
pub const VOTING_PERIOD: i64 = 3 * 24 * 60 * 60;
/// Sample receipt hash (in the app, the SHA-256 of the receipt image).
pub const RECEIPT: [u8; 32] = [7u8; 32];

pub fn token_program() -> Pubkey {
    anchor_spl::token::ID
}

/// Sends a transaction. The first signer pays the fee.
pub fn send(svm: &mut LiteSVM, ixs: &[Instruction], signers: &[&Keypair]) -> TransactionResult {
    svm.expire_blockhash();
    let blockhash = svm.latest_blockhash();
    let msg = Message::new_with_blockhash(ixs, Some(&signers[0].pubkey()), &blockhash);
    let mut unique: Vec<&Keypair> = Vec::new();
    for s in signers {
        if !unique.iter().any(|u| u.pubkey() == s.pubkey()) {
            unique.push(*s);
        }
    }
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &unique).unwrap();
    svm.send_transaction(tx)
}

/// The transaction must succeed; otherwise print its logs.
pub fn expect_ok(res: TransactionResult) {
    if let Err(e) = res {
        panic!(
            "The transaction should have succeeded.\nError: {:?}\nLogs:\n{}",
            e.err,
            e.meta.logs.join("\n")
        );
    }
}

/// The transaction must fail and the logs must contain the expected error.
pub fn expect_err(res: TransactionResult, needle: &str) {
    match res {
        Ok(meta) => panic!(
            "The transaction should have failed with '{}' but succeeded.\nLogs:\n{}",
            needle,
            meta.logs.join("\n")
        ),
        Err(e) => {
            let logs = e.meta.logs.join("\n");
            assert!(
                logs.contains(needle),
                "Expected error '{}' not found.\nError: {:?}\nLogs:\n{}",
                needle,
                e.err,
                logs
            );
        }
    }
}

pub struct TestEnv {
    pub svm: LiteSVM,
    pub program_id: Pubkey,
    pub manager: Keypair,
    /// residents[i] -> owner of flat i+1
    pub residents: Vec<Keypair>,
    pub mint: Pubkey,
    pub apartment: Pubkey,
    pub vault: Pubkey,
    pub total_flats: u16,
}

impl TestEnv {
    /// Creates the apartment but does not register flats.
    pub fn new(total_flats: u16) -> Self {
        let program_id = seffaf_apartman::id();
        let mut svm = LiteSVM::new();
        let bytes = include_bytes!(concat!(
            env!("CARGO_TARGET_TMPDIR"),
            "/../deploy/seffaf_apartman.so"
        ));
        svm.add_program(program_id, bytes).unwrap();

        let manager = Keypair::new();
        svm.airdrop(&manager.pubkey(), 100 * LAMPORTS).unwrap();
        let residents: Vec<Keypair> = (0..total_flats).map(|_| Keypair::new()).collect();
        for r in &residents {
            svm.airdrop(&r.pubkey(), 10 * LAMPORTS).unwrap();
        }

        let mint = Pubkey::new_unique();
        let (apartment, _) = Pubkey::find_program_address(
            &[APARTMENT_SEED, manager.pubkey().as_ref()],
            &program_id,
        );
        let (vault, _) =
            Pubkey::find_program_address(&[VAULT_SEED, apartment.as_ref()], &program_id);

        let mut env = Self {
            svm,
            program_id,
            manager,
            residents,
            mint,
            apartment,
            vault,
            total_flats,
        };
        env.create_mint(mint);

        let ix = Instruction::new_with_bytes(
            program_id,
            &seffaf_apartman::instruction::InitApartment {
                name: "Test Apartment".to_string(),
                total_flats,
                monthly_dues: 1000 * TL,
                voting_period: VOTING_PERIOD,
            }
            .data(),
            seffaf_apartman::accounts::InitApartment {
                creator: env.manager.pubkey(),
                apartment,
                mint,
                vault,
                token_program: token_program(),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        expect_ok(send(&mut env.svm, &[ix], &[&env.manager]));
        env
    }

    /// Creates the apartment, registers all flats and locks setup.
    pub fn setup(total_flats: u16) -> Self {
        let mut env = Self::new(total_flats);
        env.register_all();
        let manager = env.manager.insecure_clone();
        expect_ok(env.finalize(&manager));
        env
    }

    pub fn resident(&self, flat_no: u16) -> Keypair {
        self.residents[(flat_no - 1) as usize].insecure_clone()
    }

    // ---------- PDAs ----------

    pub fn flat_pda(&self, flat_no: u16) -> Pubkey {
        Pubkey::find_program_address(
            &[FLAT_SEED, self.apartment.as_ref(), &flat_no.to_le_bytes()],
            &self.program_id,
        )
        .0
    }

    pub fn proposal_pda(&self, id: u64) -> Pubkey {
        Pubkey::find_program_address(
            &[PROPOSAL_SEED, self.apartment.as_ref(), &id.to_le_bytes()],
            &self.program_id,
        )
        .0
    }

    pub fn vote_pda(&self, proposal: &Pubkey, flat_no: u16) -> Pubkey {
        Pubkey::find_program_address(
            &[VOTE_SEED, proposal.as_ref(), &flat_no.to_le_bytes()],
            &self.program_id,
        )
        .0
    }

    // ---------- Reading accounts ----------

    pub fn fetch<T: AccountDeserialize>(&self, address: &Pubkey) -> T {
        let account = self.svm.get_account(address).expect("account not found");
        let mut data: &[u8] = &account.data;
        T::try_deserialize(&mut data).expect("account could not be deserialized")
    }

    pub fn apartment_state(&self) -> Apartment {
        self.fetch(&self.apartment)
    }

    pub fn flat_state(&self, flat_no: u16) -> Flat {
        self.fetch(&self.flat_pda(flat_no))
    }

    pub fn proposal_state(&self, proposal: &Pubkey) -> Proposal {
        self.fetch(proposal)
    }

    // ---------- Token accounts (created directly in memory) ----------

    fn create_mint(&mut self, mint: Pubkey) {
        // SPL Token Mint layout: 82 bytes
        let mut data = vec![0u8; 82];
        data[0..4].copy_from_slice(&1u32.to_le_bytes()); // has a mint authority
        data[4..36].copy_from_slice(self.manager.pubkey().as_ref());
        data[36..44].copy_from_slice(&0u64.to_le_bytes()); // supply
        data[44] = DECIMALS;
        data[45] = 1; // initialized
        let lamports = self.svm.minimum_balance_for_rent_exemption(data.len());
        self.svm
            .set_account(
                mint,
                Account {
                    lamports,
                    data,
                    owner: token_program(),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
    }

    /// Creates a token account for `owner` holding `amount` tTRY.
    pub fn create_token_account(&mut self, owner: &Pubkey, amount: u64) -> Pubkey {
        let address = Pubkey::new_unique();
        // SPL Token Account layout: 165 bytes
        let mut data = vec![0u8; 165];
        data[0..32].copy_from_slice(self.mint.as_ref());
        data[32..64].copy_from_slice(owner.as_ref());
        data[64..72].copy_from_slice(&amount.to_le_bytes());
        data[108] = 1; // state: initialized
        let lamports = self.svm.minimum_balance_for_rent_exemption(data.len());
        self.svm
            .set_account(
                address,
                Account {
                    lamports,
                    data,
                    owner: token_program(),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        address
    }

    pub fn token_balance(&self, address: &Pubkey) -> u64 {
        let account = self.svm.get_account(address).expect("token account missing");
        u64::from_le_bytes(account.data[64..72].try_into().unwrap())
    }

    pub fn vault_balance(&self) -> u64 {
        self.token_balance(&self.vault)
    }

    // ---------- Time ----------

    pub fn warp(&mut self, seconds: i64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.unix_timestamp += seconds;
        self.svm.set_sysvar(&clock);
    }

    // ---------- Program calls ----------

    pub fn register_flat(&mut self, signer: &Keypair, flat_no: u16, owner: Pubkey) -> TransactionResult {
        let ix = Instruction::new_with_bytes(
            self.program_id,
            &seffaf_apartman::instruction::RegisterFlat { flat_no, owner }.data(),
            seffaf_apartman::accounts::RegisterFlat {
                manager: signer.pubkey(),
                apartment: self.apartment,
                flat: self.flat_pda(flat_no),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], &[signer])
    }

    pub fn register_all(&mut self) {
        let manager = self.manager.insecure_clone();
        for flat_no in 1..=self.total_flats {
            let owner = self.resident(flat_no).pubkey();
            expect_ok(self.register_flat(&manager, flat_no, owner));
        }
    }

    pub fn finalize(&mut self, signer: &Keypair) -> TransactionResult {
        let ix = Instruction::new_with_bytes(
            self.program_id,
            &seffaf_apartman::instruction::FinalizeSetup {}.data(),
            seffaf_apartman::accounts::FinalizeSetup {
                manager: signer.pubkey(),
                apartment: self.apartment,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], &[signer])
    }

    /// `payer` pays dues from their own wallet (a fresh token account holding `amount`).
    pub fn pay_dues(&mut self, payer: &Keypair, flat_no: u16, amount: u64) -> TransactionResult {
        let payer_token = self.create_token_account(&payer.pubkey(), amount);
        let ix = Instruction::new_with_bytes(
            self.program_id,
            &seffaf_apartman::instruction::PayDues { amount }.data(),
            seffaf_apartman::accounts::PayDues {
                payer: payer.pubkey(),
                apartment: self.apartment,
                flat: self.flat_pda(flat_no),
                mint: self.mint,
                payer_token,
                vault: self.vault,
                token_program: token_program(),
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], &[payer])
    }

    /// Every flat pays its dues.
    pub fn pay_all(&mut self, amount: u64) {
        for flat_no in 1..=self.total_flats {
            let r = self.resident(flat_no);
            expect_ok(self.pay_dues(&r, flat_no, amount));
        }
    }

    /// Opens a proposal. The returned address is the account created if it succeeds.
    pub fn create_proposal(
        &mut self,
        signer: &Keypair,
        kind: ProposalKind,
        receipt_hash: [u8; 32],
        proposer_flat: Option<u16>,
    ) -> (Pubkey, TransactionResult) {
        let id = self.apartment_state().proposal_count;
        let proposal = self.proposal_pda(id);
        let ix = Instruction::new_with_bytes(
            self.program_id,
            &seffaf_apartman::instruction::CreateProposal {
                kind,
                receipt_hash,
                description: "Test proposal".to_string(),
            }
            .data(),
            seffaf_apartman::accounts::CreateProposal {
                proposer: signer.pubkey(),
                apartment: self.apartment,
                proposal,
                vault: self.vault,
                proposer_flat: proposer_flat.map(|n| self.flat_pda(n)),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        let res = send(&mut self.svm, &[ix], &[signer]);
        (proposal, res)
    }

    /// The manager opens a payment proposal; it must succeed.
    pub fn propose_payment(&mut self, recipient: Pubkey, amount: u64) -> Pubkey {
        let manager = self.manager.insecure_clone();
        let (p, res) = self.create_proposal(
            &manager,
            ProposalKind::Payment { recipient, amount },
            RECEIPT,
            None,
        );
        expect_ok(res);
        p
    }

    pub fn vote(&mut self, voter: &Keypair, proposal: &Pubkey, flat_no: u16, approve: bool) -> TransactionResult {
        let ix = Instruction::new_with_bytes(
            self.program_id,
            &seffaf_apartman::instruction::CastVote { approve }.data(),
            seffaf_apartman::accounts::CastVote {
                voter: voter.pubkey(),
                apartment: self.apartment,
                proposal: *proposal,
                flat: self.flat_pda(flat_no),
                vote_record: self.vote_pda(proposal, flat_no),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], &[voter])
    }

    /// Owners of `flat_nos` vote in turn; every vote must succeed.
    pub fn votes(&mut self, proposal: &Pubkey, flat_nos: &[u16], approve: bool) {
        for &n in flat_nos {
            let r = self.resident(n);
            expect_ok(self.vote(&r, proposal, n, approve));
        }
    }

    pub fn execute(
        &mut self,
        executor: &Keypair,
        proposal: &Pubkey,
        recipient_token: Option<Pubkey>,
        target_flat: Option<u16>,
    ) -> TransactionResult {
        let is_payment = recipient_token.is_some();
        let ix = Instruction::new_with_bytes(
            self.program_id,
            &seffaf_apartman::instruction::ExecuteProposal {}.data(),
            seffaf_apartman::accounts::ExecuteProposal {
                executor: executor.pubkey(),
                apartment: self.apartment,
                proposal: *proposal,
                vault: is_payment.then_some(self.vault),
                mint: is_payment.then_some(self.mint),
                recipient_token,
                target_flat: target_flat.map(|n| self.flat_pda(n)),
                token_program: is_payment.then_some(token_program()),
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], &[executor])
    }

    pub fn cancel(&mut self, caller: &Keypair, proposal: &Pubkey) -> TransactionResult {
        let ix = Instruction::new_with_bytes(
            self.program_id,
            &seffaf_apartman::instruction::CancelProposal {}.data(),
            seffaf_apartman::accounts::CancelProposal {
                caller: caller.pubkey(),
                apartment: self.apartment,
                proposal: *proposal,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], &[caller])
    }
}
