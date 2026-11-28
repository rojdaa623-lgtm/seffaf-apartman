use anchor_lang::prelude::*;

/// An apartment building and its shared vault.
/// PDA: ["apartment", creator]
#[account]
#[derive(InitSpace)]
pub struct Apartment {
    /// Whoever created the apartment (PDA seed, immutable).
    pub creator: Pubkey,
    /// Current manager. Changes only by vote.
    pub manager: Pubkey,
    /// Dues token (tTRY in the hackathon demo).
    pub mint: Pubkey,
    /// Shared vault token account. Owned by this apartment PDA.
    pub vault: Pubkey,
    #[max_len(50)]
    pub name: String,
    /// Total number of flats. Fixed at creation, never changes.
    pub total_flats: u16,
    /// Number of flats registered during setup.
    pub registered_flats: u16,
    /// Monthly dues amount (in the token's smallest unit).
    pub monthly_dues: u64,
    /// How long a proposal stays open for voting (seconds).
    pub voting_period: i64,
    /// If true, flat registration is closed and changes happen only by vote.
    pub setup_locked: bool,
    /// Number of proposals opened so far. Used as the next proposal's id.
    pub proposal_count: u64,
    pub bump: u8,
}

impl Apartment {
    /// Yes votes needed for a proposal to pass: more than half of all flats.
    /// The denominator is the TOTAL number of flats, not the number of voters.
    /// 4 flats -> 3, 5 flats -> 3, 10 flats -> 6.
    pub fn approval_threshold(&self) -> u16 {
        self.total_flats / 2 + 1
    }
}

/// A flat and the wallet linked to it.
/// PDA: ["flat", apartment, flat_no (u16 LE)]
#[account]
#[derive(InitSpace)]
pub struct Flat {
    pub apartment: Pubkey,
    /// Flat number (1..=total_flats).
    pub flat_no: u16,
    /// Wallet that votes on behalf of this flat.
    pub owner: Pubkey,
    /// Total dues paid into the vault for this flat.
    pub total_paid: u64,
    pub bump: u8,
}

/// Proposal kinds. Anything that moves money out or changes the rules is a proposal.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, InitSpace, Debug)]
pub enum ProposalKind {
    /// Receipt-backed payment. Only the manager can open one.
    Payment { recipient: Pubkey, amount: u64 },
    /// Changes a flat's wallet (lost phone, flat sold).
    ChangeWallet { flat_no: u16, new_owner: Pubkey },
    /// Changes the manager.
    ChangeManager { new_manager: Pubkey },
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum ProposalStatus {
    Active,
    Executed,
    Cancelled,
}

/// A proposal.
/// PDA: ["proposal", apartment, id (u64 LE)]
#[account]
#[derive(InitSpace)]
pub struct Proposal {
    pub apartment: Pubkey,
    pub id: u64,
    pub proposer: Pubkey,
    pub kind: ProposalKind,
    /// SHA-256 of the receipt image. A swapped receipt will not match.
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

/// A flat's vote on a proposal.
/// PDA: ["vote", proposal, flat_no (u16 LE)] -> one vote per flat.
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
