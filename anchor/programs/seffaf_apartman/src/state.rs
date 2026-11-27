use anchor_lang::prelude::*;

/// Bir apartman ve onun ortak kasası.
/// PDA: ["apartment", creator]
#[account]
#[derive(InitSpace)]
pub struct Apartment {
    /// Apartmanı kuran kişi (PDA tohumu, değişmez).
    pub creator: Pubkey,
    /// Şu anki yönetici. Yalnızca oylamayla değişir.
    pub manager: Pubkey,
    /// Aidat token'ı (hackathon'da tTRY).
    pub mint: Pubkey,
    /// Ortak kasa token hesabı. Sahibi bu apartman PDA'sı.
    pub vault: Pubkey,
    #[max_len(50)]
    pub name: String,
    /// Toplam daire sayısı. Kurulumda sabitlenir, asla değişmez.
    pub total_flats: u16,
    /// Kurulum sırasında kaydedilen daire sayısı.
    pub registered_flats: u16,
    /// Aylık aidat tutarı (token'ın en küçük biriminde).
    pub monthly_dues: u64,
    /// Bir önerinin oylamaya açık kalacağı süre (saniye).
    pub voting_period: i64,
    /// true ise daire kaydı kapalıdır, değişiklikler yalnızca oylamayla yapılır.
    pub setup_locked: bool,
    /// Açılan öneri sayısı. Yeni önerinin numarası olarak kullanılır.
    pub proposal_count: u64,
    pub bump: u8,
}

impl Apartment {
    /// Bir önerinin geçmesi için gereken evet oyu: toplam dairenin yarısından fazlası.
    /// Payda oy verenler değil, TOPLAM daire sayısıdır.
    /// 4 daire -> 3, 5 daire -> 3, 10 daire -> 6.
    pub fn approval_threshold(&self) -> u16 {
        self.total_flats / 2 + 1
    }
}

/// Bir daire ve ona bağlı cüzdan.
/// PDA: ["flat", apartment, flat_no (u16 LE)]
#[account]
#[derive(InitSpace)]
pub struct Flat {
    pub apartment: Pubkey,
    /// Daire numarası (1..=total_flats).
    pub flat_no: u16,
    /// Bu daire adına oy veren cüzdan.
    pub owner: Pubkey,
    /// Bu daire adına kasaya yatırılan toplam aidat.
    pub total_paid: u64,
    pub bump: u8,
}

/// Öneri türleri. Kasadan çıkan her şey ve kuralları değiştiren her şey bir öneridir.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, InitSpace, Debug)]
pub enum ProposalKind {
    /// Fişe dayalı harcama. Yalnızca yönetici açar.
    Payment { recipient: Pubkey, amount: u64 },
    /// Bir dairenin cüzdanını değiştirir (telefon kaybı, daire satışı).
    ChangeWallet { flat_no: u16, new_owner: Pubkey },
    /// Yöneticiyi değiştirir.
    ChangeManager { new_manager: Pubkey },
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum ProposalStatus {
    Active,
    Executed,
    Cancelled,
}

/// Bir öneri.
/// PDA: ["proposal", apartment, id (u64 LE)]
#[account]
#[derive(InitSpace)]
pub struct Proposal {
    pub apartment: Pubkey,
    pub id: u64,
    pub proposer: Pubkey,
    pub kind: ProposalKind,
    /// Fiş görselinin SHA-256 hash'i. Fiş sonradan değiştirilirse eşleşmez.
    pub receipt_hash: [u8; 32],
    #[max_len(200)]
    pub description: String,
    pub yes_votes: u16,
    pub no_votes: u16,
    pub created_at: i64,
    pub deadline: i64,
    pub status: ProposalStatus,
    pub executed_at: i64,
    pub bump: u8,
}

/// Bir dairenin bir öneriye verdiği oy.
/// PDA: ["vote", proposal, flat_no (u16 LE)] -> daire başına tek oy.
#[account]
#[derive(InitSpace)]
pub struct VoteRecord {
    pub proposal: Pubkey,
    pub flat_no: u16,
    pub voter: Pubkey,
    pub approve: bool,
    pub voted_at: i64,
    pub bump: u8,
}
