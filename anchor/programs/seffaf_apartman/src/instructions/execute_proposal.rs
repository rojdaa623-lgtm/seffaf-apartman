use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{
    constants::*,
    error::ErrorCode,
    state::{Apartment, Flat, Proposal, ProposalKind, ProposalStatus},
};

/// Executes the proposal if yes votes exceed half of the total number of flats.
/// Anyone can call it: with enough approvals the outcome is final.
/// An executed proposal is locked and cannot be executed twice.
///
/// Accounts required per proposal kind:
/// - Payment: vault, mint, recipient_token, token_program
/// - ChangeWallet: target_flat
/// - ChangeManager: no extra accounts
#[derive(Accounts)]
pub struct ExecuteProposal<'info> {
    pub executor: Signer<'info>,

    #[account(mut)]
    pub apartment: Account<'info, Apartment>,

    #[account(mut, has_one = apartment @ ErrorCode::AccountMismatch)]
    pub proposal: Account<'info, Proposal>,

    #[account(mut)]
    pub vault: Option<InterfaceAccount<'info, TokenAccount>>,

    pub mint: Option<InterfaceAccount<'info, Mint>>,

    #[account(mut)]
    pub recipient_token: Option<InterfaceAccount<'info, TokenAccount>>,

    #[account(mut)]
    pub target_flat: Option<Account<'info, Flat>>,

    pub token_program: Option<Interface<'info, TokenInterface>>,
}

pub fn handle_execute_proposal(ctx: Context<ExecuteProposal>) -> Result<()> {
    let threshold = ctx.accounts.apartment.approval_threshold();
    let apartment_key = ctx.accounts.apartment.key();

    {
        let proposal = &ctx.accounts.proposal;
        require!(
            proposal.status == ProposalStatus::Active,
            ErrorCode::ProposalNotActive
        );
        require!(
            proposal.yes_votes >= threshold,
            ErrorCode::ThresholdNotReached
        );
    }

    // Lock first, then apply: the same proposal can never be executed twice.
    let now = Clock::get()?.unix_timestamp;
    let kind = ctx.accounts.proposal.kind.clone();
    {
        let proposal = &mut ctx.accounts.proposal;
        proposal.status = ProposalStatus::Executed;
        proposal.executed_at = now;
    }

    match kind {
        ProposalKind::Payment { recipient, amount } => {
            let vault = ctx
                .accounts
                .vault
                .as_ref()
                .ok_or(ErrorCode::MissingAccount)?;
            let mint = ctx.accounts.mint.as_ref().ok_or(ErrorCode::MissingAccount)?;
            let recipient_token = ctx
                .accounts
                .recipient_token
                .as_ref()
                .ok_or(ErrorCode::MissingAccount)?;
            let token_program = ctx
                .accounts
                .token_program
                .as_ref()
                .ok_or(ErrorCode::MissingAccount)?;

            let apartment = &ctx.accounts.apartment;
            require_keys_eq!(vault.key(), apartment.vault, ErrorCode::AccountMismatch);
            require_keys_eq!(mint.key(), apartment.mint, ErrorCode::AccountMismatch);
            require_keys_eq!(
                recipient_token.mint,
                apartment.mint,
                ErrorCode::AccountMismatch
            );
            // Money can only go to the recipient written in the proposal.
            require_keys_eq!(
                recipient_token.owner,
                recipient,
                ErrorCode::RecipientMismatch
            );
            require!(vault.amount >= amount, ErrorCode::InsufficientVaultBalance);

            // The vault is owned by the apartment PDA: the program signs, not a person.
            let creator = apartment.creator;
            let bump = [apartment.bump];
            let signer_seeds: &[&[&[u8]]] = &[&[APARTMENT_SEED, creator.as_ref(), &bump]];

            let cpi_accounts = TransferChecked {
                from: vault.to_account_info(),
                mint: mint.to_account_info(),
                to: recipient_token.to_account_info(),
                authority: ctx.accounts.apartment.to_account_info(),
            };
            let cpi_ctx =
                CpiContext::new_with_signer(token_program.key(), cpi_accounts, signer_seeds);
            token_interface::transfer_checked(cpi_ctx, amount, mint.decimals)?;

            msg!("Odeme yapildi: {} -> {}", amount, recipient);
        }
        ProposalKind::ChangeWallet { flat_no, new_owner } => {
            let flat = ctx
                .accounts
                .target_flat
                .as_mut()
                .ok_or(ErrorCode::MissingAccount)?;
            require_keys_eq!(flat.apartment, apartment_key, ErrorCode::AccountMismatch);
            require!(flat.flat_no == flat_no, ErrorCode::AccountMismatch);
            flat.owner = new_owner;
            msg!("Daire {} cuzdani degisti: {}", flat_no, new_owner);
        }
        ProposalKind::ChangeManager { new_manager } => {
            ctx.accounts.apartment.manager = new_manager;
            msg!("Yeni yonetici: {}", new_manager);
        }
    }

    Ok(())
}
