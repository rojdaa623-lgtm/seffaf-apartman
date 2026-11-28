use anchor_lang::prelude::*;

// Messages are in Turkish on purpose: they are what Turkish residents would see in a
// wallet or explorer. The web app maps each error code to English (app/src/lib/solana.ts).
// They are kept unchanged so this source matches the program deployed on devnet.
#[error_code]
pub enum ErrorCode {
    #[msg("Bu islemi yalnizca yonetici yapabilir")]
    NotManager,
    #[msg("Bu islemi yalnizca yonetici veya bir daire sahibi yapabilir")]
    NotAuthorized,
    #[msg("Kurulum kilitlendi: daire kaydi kapali, degisiklikler yalnizca oylamayla")]
    SetupLocked,
    #[msg("Kurulum henuz kilitlenmedi")]
    SetupNotLocked,
    #[msg("Gecersiz daire numarasi")]
    InvalidFlatNumber,
    #[msg("Tum daireler kaydedilmeden kurulum kilitlenemez")]
    FlatsNotAllRegistered,
    #[msg("Gecersiz toplam daire sayisi")]
    InvalidTotalFlats,
    #[msg("Gecersiz oylama suresi")]
    InvalidVotingPeriod,
    #[msg("Apartman adi cok uzun")]
    NameTooLong,
    #[msg("Aciklama cok uzun")]
    DescriptionTooLong,
    #[msg("Tutar sifirdan buyuk olmali")]
    InvalidAmount,
    #[msg("Kasada yeterli para yok")]
    InsufficientVaultBalance,
    #[msg("Gecersiz cuzdan adresi")]
    InvalidOwner,
    #[msg("Harcama onerisi icin fis hash'i zorunlu")]
    ReceiptRequired,
    #[msg("Bu dairenin sahibi degilsiniz")]
    NotFlatOwner,
    #[msg("Oneri aktif degil")]
    ProposalNotActive,
    #[msg("Oylama suresi doldu")]
    VotingClosed,
    #[msg("Yeterli onay yok: dairelerin yarisindan fazlasi onaylamali")]
    ThresholdNotReached,
    #[msg("Gerekli bir hesap eksik")]
    MissingAccount,
    #[msg("Hesap bu apartmana ait degil veya beklenen hesap degil")]
    AccountMismatch,
    #[msg("Alici hesabi onerideki aliciya ait degil")]
    RecipientMismatch,
    #[msg("Bu oneriyi kapatma yetkiniz yok veya oneri henuz suresi dolmadi")]
    CannotCancel,
    #[msg("Hesaplama tasmasi")]
    MathOverflow,
}
