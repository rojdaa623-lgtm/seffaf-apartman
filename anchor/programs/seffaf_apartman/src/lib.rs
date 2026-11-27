//! Şeffaf Apartman
//!
//! Aidatlar yöneticinin hesabına değil, sahibi bu program olan ortak bir kasaya gider.
//! Kasadan para çıkması (ve sistemin kurallarının değişmesi) için
//! dairelerin yarısından fazlasının onayı gerekir. Yönetici tek başına para çekemez.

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

    /// Apartmanı ve ortak kasayı oluşturur. Toplam daire sayısı burada sabitlenir.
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

    /// Bir daireyi bir cüzdana bağlar (yalnızca kurulumda, daire başına bir kez).
    pub fn register_flat(ctx: Context<RegisterFlat>, flat_no: u16, owner: Pubkey) -> Result<()> {
        instructions::register_flat::handle_register_flat(ctx, flat_no, owner)
    }

    /// Kurulumu kilitler. Bundan sonra her değişiklik oylamayla.
    pub fn finalize_setup(ctx: Context<FinalizeSetup>) -> Result<()> {
        instructions::finalize_setup::handle_finalize_setup(ctx)
    }

    /// Aidatı ortak kasaya yatırır.
    pub fn pay_dues(ctx: Context<PayDues>, amount: u64) -> Result<()> {
        instructions::pay_dues::handle_pay_dues(ctx, amount)
    }

    /// Yeni bir öneri açar (harcama, cüzdan değişikliği, yönetici değişikliği).
    pub fn create_proposal(
        ctx: Context<CreateProposal>,
        kind: ProposalKind,
        receipt_hash: [u8; 32],
        description: String,
    ) -> Result<()> {
        instructions::create_proposal::handle_create_proposal(ctx, kind, receipt_hash, description)
    }

    /// Daire sahibi onay ya da ret verir. Daire başına tek oy.
    pub fn cast_vote(ctx: Context<CastVote>, approve: bool) -> Result<()> {
        instructions::cast_vote::handle_cast_vote(ctx, approve)
    }

    /// Yeterli onay varsa öneriyi uygular. Herkes çağırabilir.
    pub fn execute_proposal(ctx: Context<ExecuteProposal>) -> Result<()> {
        instructions::execute_proposal::handle_execute_proposal(ctx)
    }

    /// Öneriyi kapatır (açan kişi geri çeker ya da süresi dolmuş başarısız öneri).
    pub fn cancel_proposal(ctx: Context<CancelProposal>) -> Result<()> {
        instructions::cancel_proposal::handle_cancel_proposal(ctx)
    }
}
