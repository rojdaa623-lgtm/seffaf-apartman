use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{
    error::ErrorCode,
    state::{Apartment, Flat},
};

/// Pays dues into the shared vault. Anyone can pay on behalf of any flat
/// (e.g. a landlord for a tenant). The payment is recorded on the flat.
#[derive(Accounts)]
pub struct PayDues<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    pub apartment: Account<'info, Apartment>,

    #[account(mut, has_one = apartment @ ErrorCode::AccountMismatch)]
    pub flat: Account<'info, Flat>,

    #[account(address = apartment.mint @ ErrorCode::AccountMismatch)]
    pub mint: InterfaceAccount<'info, Mint>,

    #[account(
        mut,
        token::mint = mint,
        token::authority = payer,
        token::token_program = token_program
    )]
    pub payer_token: InterfaceAccount<'info, TokenAccount>,

    #[account(mut, address = apartment.vault @ ErrorCode::AccountMismatch)]
    pub vault: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Interface<'info, TokenInterface>,
}

pub fn handle_pay_dues(ctx: Context<PayDues>, amount: u64) -> Result<()> {
    require!(amount > 0, ErrorCode::InvalidAmount);

    let cpi_accounts = TransferChecked {
        from: ctx.accounts.payer_token.to_account_info(),
        mint: ctx.accounts.mint.to_account_info(),
        to: ctx.accounts.vault.to_account_info(),
        authority: ctx.accounts.payer.to_account_info(),
    };
    let cpi_ctx = CpiContext::new(ctx.accounts.token_program.key(), cpi_accounts);
    token_interface::transfer_checked(cpi_ctx, amount, ctx.accounts.mint.decimals)?;

    let flat = &mut ctx.accounts.flat;
    flat.total_paid = flat
        .total_paid
        .checked_add(amount)
        .ok_or(ErrorCode::MathOverflow)?;

    msg!("Daire {} aidat odedi: {}", flat.flat_no, amount);
    Ok(())
}
