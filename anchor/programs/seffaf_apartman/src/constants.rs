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

/// Apartman adı en fazla kaç karakter (byte) olabilir.
pub const MAX_NAME_LEN: usize = 50;

/// Öneri açıklaması en fazla kaç karakter (byte) olabilir.
pub const MAX_DESCRIPTION_LEN: usize = 200;

/// Bir apartmanda en fazla kaç daire olabilir.
pub const MAX_FLATS: u16 = 500;

/// Oylama süresi sınırları (saniye). Demo için en az 1 dakika, en fazla 30 gün.
pub const MIN_VOTING_PERIOD: i64 = 60;
pub const MAX_VOTING_PERIOD: i64 = 30 * 24 * 60 * 60;
