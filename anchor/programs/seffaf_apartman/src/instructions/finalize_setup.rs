use anchor_lang::prelude::*;

use crate::{error::ErrorCode, state::Apartment};

/// Locks setup. All flats must be registered.
/// After this, flat registration is closed for good.
/// Wallet and manager changes can then only happen by vote.
#[derive(Accounts)]
pub struct FinalizeSetup<'info> {
    pub manager: Signer<'info>,

    #[account(mut, has_one = manager @ ErrorCode::NotManager)]
    pub apartment: Account<'info, Apartment>,
}

pub fn handle_finalize_setup(ctx: Context<FinalizeSetup>) -> Result<()> {
    let apartment = &mut ctx.accounts.apartment;
    require!(!apartment.setup_locked, ErrorCode::SetupLocked);
    require!(
        apartment.registered_flats == apartment.total_flats,
        ErrorCode::FlatsNotAllRegistered
    );

    apartment.setup_locked = true;
    msg!("Kurulum kilitlendi. Artik her degisiklik oylamayla.");
    Ok(())
}
