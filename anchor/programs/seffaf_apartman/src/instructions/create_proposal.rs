use anchor_lang::prelude::*;
use anchor_spl::token_interface::TokenAccount;

use crate::{
    constants::*,
    error::ErrorCode,
    state::{Apartment, Flat, Proposal, ProposalKind, ProposalStatus},
};

/// Yeni bir öneri açar. Üç tür vardır:
/// - Payment (harcama): yalnızca yönetici açar, fiş hash'i zorunlu,
///   tutar kasadaki parayı aşamaz.
/// - ChangeWallet (cüzdan değişikliği): yönetici veya herhangi bir daire sahibi açar.
/// - ChangeManager (yönetici değişikliği): yönetici veya herhangi bir daire sahibi açar.
#[derive(Accounts)]
pub struct CreateProposal<'info> {
    #[account(mut)]
    pub proposer: Signer<'info>,

    #[account(mut)]
    pub apartment: Account<'info, Apartment>,

    #[account(
        init,
        payer = proposer,
        space = 8 + Proposal::INIT_SPACE,
        seeds = [
            PROPOSAL_SEED,
            apartment.key().as_ref(),
            &apartment.proposal_count.to_le_bytes()
        ],
        bump
    )]
    pub proposal: Account<'info, Proposal>,

    /// Kasa bakiyesini kontrol etmek için.
    #[account(address = apartment.vault @ ErrorCode::AccountMismatch)]
    pub vault: InterfaceAccount<'info, TokenAccount>,

    /// Daire sahibi olarak öneri açılıyorsa, öneriyi açanın dairesi.
    pub proposer_flat: Option<Account<'info, Flat>>,

    pub system_program: Program<'info, System>,
}

pub fn handle_create_proposal(
    ctx: Context<CreateProposal>,
    kind: ProposalKind,
    receipt_hash: [u8; 32],
    description: String,
) -> Result<()> {
    let apartment = &ctx.accounts.apartment;
    let proposer = ctx.accounts.proposer.key();

    require!(apartment.setup_locked, ErrorCode::SetupNotLocked);
    require!(
        description.len() <= MAX_DESCRIPTION_LEN,
        ErrorCode::DescriptionTooLong
    );

    let is_manager = proposer == apartment.manager;
    let is_flat_owner = match &ctx.accounts.proposer_flat {
        Some(flat) => flat.apartment == apartment.key() && flat.owner == proposer,
        None => false,
    };

    match &kind {
        ProposalKind::Payment { recipient, amount } => {
            require!(is_manager, ErrorCode::NotManager);
            require!(*amount > 0, ErrorCode::InvalidAmount);
            require!(
                *amount <= ctx.accounts.vault.amount,
                ErrorCode::InsufficientVaultBalance
            );
            require_keys_neq!(*recipient, Pubkey::default(), ErrorCode::InvalidOwner);
            require!(receipt_hash != [0u8; 32], ErrorCode::ReceiptRequired);
        }
        ProposalKind::ChangeWallet { flat_no, new_owner } => {
            require!(is_manager || is_flat_owner, ErrorCode::NotAuthorized);
            require!(
                *flat_no >= 1 && *flat_no <= apartment.total_flats,
                ErrorCode::InvalidFlatNumber
            );
            require_keys_neq!(*new_owner, Pubkey::default(), ErrorCode::InvalidOwner);
        }
        ProposalKind::ChangeManager { new_manager } => {
            require!(is_manager || is_flat_owner, ErrorCode::NotAuthorized);
            require_keys_neq!(*new_manager, Pubkey::default(), ErrorCode::InvalidOwner);
        }
    }

    let now = Clock::get()?.unix_timestamp;
    let apartment_key = apartment.key();
    let id = apartment.proposal_count;
    let deadline = now
        .checked_add(apartment.voting_period)
        .ok_or(ErrorCode::MathOverflow)?;

    let proposal = &mut ctx.accounts.proposal;
    proposal.apartment = apartment_key;
    proposal.id = id;
    proposal.proposer = proposer;
    proposal.kind = kind;
    proposal.receipt_hash = receipt_hash;
    proposal.description = description;
    proposal.yes_votes = 0;
    proposal.no_votes = 0;
    proposal.created_at = now;
    proposal.deadline = deadline;
    proposal.status = ProposalStatus::Active;
    proposal.executed_at = 0;
    proposal.bump = ctx.bumps.proposal;

    let apartment = &mut ctx.accounts.apartment;
    apartment.proposal_count = apartment
        .proposal_count
        .checked_add(1)
        .ok_or(ErrorCode::MathOverflow)?;

    msg!("Oneri #{} acildi", id);
    Ok(())
}
