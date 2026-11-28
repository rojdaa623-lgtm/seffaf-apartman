//! Şeffaf Apartman
//!
//! Dues go not to the manager's account but to a shared vault owned by this program.
//! Moving money out of the vault (or changing the system's rules) requires
//! approval from more than half of the flats. The manager can never withdraw alone.

pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("GdXMRqP1fFbgaLWX7a9pmXtZJvumWGK6vngRn2B5U9UV");

#[program]
pub mod seffaf_apartman {
    use super::*;

    /// Creates the apartment and its shared vault. The total number of flats is fixed here.
    pub fn init_apartment(
        ctx: Context<InitApartment>,
        name: String,
        total_flats: u16,
        monthly_dues: u64,
        voting_period: i64,
    ) -> Result<()> {
        instructions::init_apartment::handle_init_apartment(
            ctx,
            name,
            total_flats,
            monthly_dues,
            voting_period,
        )
    }

    /// Links a flat to a wallet (setup only, once per flat).
    pub fn register_flat(ctx: Context<RegisterFlat>, flat_no: u16, owner: Pubkey) -> Result<()> {
        instructions::register_flat::handle_register_flat(ctx, flat_no, owner)
    }

    /// Locks setup. From then on every change goes through a vote.
    pub fn finalize_setup(ctx: Context<FinalizeSetup>) -> Result<()> {
        instructions::finalize_setup::handle_finalize_setup(ctx)
    }

    /// Pays dues into the shared vault.
    pub fn pay_dues(ctx: Context<PayDues>, amount: u64) -> Result<()> {
        instructions::pay_dues::handle_pay_dues(ctx, amount)
    }

    /// Opens a new proposal (payment, wallet change, manager change).
    pub fn create_proposal(
        ctx: Context<CreateProposal>,
        kind: ProposalKind,
        receipt_hash: [u8; 32],
        description: String,
    ) -> Result<()> {
        instructions::create_proposal::handle_create_proposal(ctx, kind, receipt_hash, description)
    }

    /// A flat owner approves or rejects. One vote per flat.
    pub fn cast_vote(ctx: Context<CastVote>, approve: bool) -> Result<()> {
        instructions::cast_vote::handle_cast_vote(ctx, approve)
    }

    /// Executes the proposal if it has enough approvals. Anyone can call it.
    pub fn execute_proposal(ctx: Context<ExecuteProposal>) -> Result<()> {
        instructions::execute_proposal::handle_execute_proposal(ctx)
    }

    /// Closes a proposal (withdrawn by its proposer, or expired without passing).
    pub fn cancel_proposal(ctx: Context<CancelProposal>) -> Result<()> {
        instructions::cancel_proposal::handle_cancel_proposal(ctx)
    }
}
