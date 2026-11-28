use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::{constants::*, error::ErrorCode, state::Apartment};

/// Creates the apartment and its shared vault.
/// The total number of flats is fixed here and can never be changed.
#[derive(Accounts)]
pub struct InitApartment<'info> {
    /// Whoever creates the apartment. Becomes the first manager.
    #[account(mut)]
    pub creator: Signer<'info>,

    #[account(
        init,
        payer = creator,
        space = 8 + Apartment::INIT_SPACE,
        seeds = [APARTMENT_SEED, creator.key().as_ref()],
        bump
    )]
    pub apartment: Account<'info, Apartment>,

    /// Token used for dues (tTRY in the hackathon demo).
    pub mint: InterfaceAccount<'info, Mint>,

    /// Shared vault. Owned by the apartment PDA: no person holds its key.
    #[account(
        init,
        payer = creator,
        seeds = [VAULT_SEED, apartment.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = apartment,
        token::token_program = token_program
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handle_init_apartment(
    ctx: Context<InitApartment>,
    name: String,
    total_flats: u16,
    monthly_dues: u64,
    voting_period: i64,
) -> Result<()> {
    require!(name.len() <= MAX_NAME_LEN, ErrorCode::NameTooLong);
    require!(
        total_flats >= 1 && total_flats <= MAX_FLATS,
        ErrorCode::InvalidTotalFlats
    );
    require!(monthly_dues > 0, ErrorCode::InvalidAmount);
    require!(
        voting_period >= MIN_VOTING_PERIOD && voting_period <= MAX_VOTING_PERIOD,
        ErrorCode::InvalidVotingPeriod
    );

    let apartment = &mut ctx.accounts.apartment;
    apartment.creator = ctx.accounts.creator.key();
    apartment.manager = ctx.accounts.creator.key();
    apartment.mint = ctx.accounts.mint.key();
    apartment.vault = ctx.accounts.vault.key();
    apartment.name = name;
    apartment.total_flats = total_flats;
    apartment.registered_flats = 0;
    apartment.monthly_dues = monthly_dues;
    apartment.voting_period = voting_period;
    apartment.setup_locked = false;
    apartment.proposal_count = 0;
    apartment.bump = ctx.bumps.apartment;

    msg!(
        "Apartman kuruldu: {} ({} daire, esik {})",
        apartment.name,
        total_flats,
        apartment.approval_threshold()
    );
    Ok(())
}
