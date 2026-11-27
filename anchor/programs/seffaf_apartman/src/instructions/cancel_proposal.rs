use anchor_lang::prelude::*;

use crate::{
    error::ErrorCode,
    state::{Apartment, Proposal, ProposalStatus},
};

/// Bir öneriyi kapatır.
/// - Öneriyi açan kişi, öneri hâlâ aktifken geri çekebilir.
/// - Süresi dolmuş ve eşiğe ulaşamamış bir öneriyi herkes kapatabilir.
#[derive(Accounts)]
pub struct CancelProposal<'info> {
    pub caller: Signer<'info>,

    pub apartment: Account<'info, Apartment>,

    #[account(mut, has_one = apartment @ ErrorCode::AccountMismatch)]
    pub proposal: Account<'info, Proposal>,
}

pub fn handle_cancel_proposal(ctx: Context<CancelProposal>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let threshold = ctx.accounts.apartment.approval_threshold();
    let caller = ctx.accounts.caller.key();
    let proposal = &mut ctx.accounts.proposal;

    require!(
        proposal.status == ProposalStatus::Active,
        ErrorCode::ProposalNotActive
    );

    let is_proposer = caller == proposal.proposer;
    let expired_and_failed = now > proposal.deadline && proposal.yes_votes < threshold;
    require!(is_proposer || expired_and_failed, ErrorCode::CannotCancel);

    proposal.status = ProposalStatus::Cancelled;
    msg!("Oneri #{} kapatildi", proposal.id);
    Ok(())
}
