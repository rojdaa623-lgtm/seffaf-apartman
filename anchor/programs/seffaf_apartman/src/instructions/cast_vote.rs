use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    state::{Apartment, Flat, Proposal, ProposalStatus, VoteRecord},
};

/// A flat owner approves or rejects a proposal.
/// The vote record is one PDA per (proposal, flat no): the same flat cannot vote twice.
/// Even if the flat changes hands, the vote is tied to the flat number, so no double voting.
#[derive(Accounts)]
pub struct CastVote<'info> {
    #[account(mut)]
    pub voter: Signer<'info>,

    pub apartment: Account<'info, Apartment>,

    #[account(mut, has_one = apartment @ ErrorCode::AccountMismatch)]
    pub proposal: Account<'info, Proposal>,

    #[account(
        has_one = apartment @ ErrorCode::AccountMismatch,
        constraint = flat.owner == voter.key() @ ErrorCode::NotFlatOwner
    )]
    pub flat: Account<'info, Flat>,

    #[account(
        init,
        payer = voter,
        space = 8 + VoteRecord::INIT_SPACE,
        seeds = [VOTE_SEED, proposal.key().as_ref(), &flat.flat_no.to_le_bytes()],
        bump
    )]
    pub vote_record: Account<'info, VoteRecord>,

    pub system_program: Program<'info, System>,
}

pub fn handle_cast_vote(ctx: Context<CastVote>, approve: bool) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let proposal = &mut ctx.accounts.proposal;

    require!(
        proposal.status == ProposalStatus::Active,
        ErrorCode::ProposalNotActive
    );
    require!(now <= proposal.deadline, ErrorCode::VotingClosed);

    if approve {
        proposal.yes_votes += 1;
    } else {
        proposal.no_votes += 1;
    }

    let record = &mut ctx.accounts.vote_record;
    record.proposal = proposal.key();
    record.flat_no = ctx.accounts.flat.flat_no;
    record.voter = ctx.accounts.voter.key();
    record.approve = approve;
    record.voted_at = now;
    record.bump = ctx.bumps.vote_record;

    msg!(
        "Daire {} oy verdi: {} (evet {}, hayir {}, esik {})",
        record.flat_no,
        if approve { "EVET" } else { "HAYIR" },
        proposal.yes_votes,
        proposal.no_votes,
        ctx.accounts.apartment.approval_threshold()
    );
    Ok(())
}
