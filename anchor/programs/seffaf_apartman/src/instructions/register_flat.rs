use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    state::{Apartment, Flat},
};

/// Bir daireyi bir cüzdana bağlar.
/// Yalnızca kurulum aşamasında, her daire numarası için bir kez yapılabilir.
/// Daire numarası 1..=toplam daire sayısı aralığında olmalıdır.
/// Bu kurallar "sahte daire" saldırısını engeller.
#[derive(Accounts)]
#[instruction(flat_no: u16)]
pub struct RegisterFlat<'info> {
    #[account(mut)]
    pub manager: Signer<'info>,

    #[account(mut, has_one = manager @ ErrorCode::NotManager)]
    pub apartment: Account<'info, Apartment>,

    /// Daire başına tek PDA: aynı daire iki kez kaydedilemez.
    #[account(
        init,
        payer = manager,
        space = 8 + Flat::INIT_SPACE,
        seeds = [FLAT_SEED, apartment.key().as_ref(), &flat_no.to_le_bytes()],
        bump
    )]
    pub flat: Account<'info, Flat>,

    pub system_program: Program<'info, System>,
}

pub fn handle_register_flat(ctx: Context<RegisterFlat>, flat_no: u16, owner: Pubkey) -> Result<()> {
    let apartment = &mut ctx.accounts.apartment;
    require!(!apartment.setup_locked, ErrorCode::SetupLocked);
    require!(
        flat_no >= 1 && flat_no <= apartment.total_flats,
        ErrorCode::InvalidFlatNumber
    );
    require_keys_neq!(owner, Pubkey::default(), ErrorCode::InvalidOwner);

    let flat = &mut ctx.accounts.flat;
    flat.apartment = apartment.key();
    flat.flat_no = flat_no;
    flat.owner = owner;
    flat.total_paid = 0;
    flat.bump = ctx.bumps.flat;

    apartment.registered_flats += 1;

    msg!(
        "Daire {} kaydedildi ({}/{})",
        flat_no,
        apartment.registered_flats,
        apartment.total_flats
    );
    Ok(())
}
