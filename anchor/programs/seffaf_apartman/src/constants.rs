use anchor_lang::prelude::*;

#[constant]
pub const APARTMENT_SEED: &[u8] = b"apartment";

#[constant]
pub const VAULT_SEED: &[u8] = b"vault";

#[constant]
pub const FLAT_SEED: &[u8] = b"flat";

#[constant]
pub const PROPOSAL_SEED: &[u8] = b"proposal";

#[constant]
pub const VOTE_SEED: &[u8] = b"vote";

/// Maximum apartment name length (bytes).
pub const MAX_NAME_LEN: usize = 50;

/// Maximum proposal description length (bytes).
pub const MAX_DESCRIPTION_LEN: usize = 200;

/// Maximum number of flats in one apartment.
pub const MAX_FLATS: u16 = 500;

/// Voting period bounds (seconds). At least 1 minute (for demos), at most 30 days.
pub const MIN_VOTING_PERIOD: i64 = 60;
pub const MAX_VOTING_PERIOD: i64 = 30 * 24 * 60 * 60;
