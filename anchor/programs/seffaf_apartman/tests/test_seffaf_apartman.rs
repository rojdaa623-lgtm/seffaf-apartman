//! Şeffaf Apartman kontrat testleri.
//! Her test plandaki bir kuralı veya saldırı senaryosunu dener.

mod common;

use anchor_lang::{
    prelude::Pubkey,
    solana_program::instruction::{AccountMeta, Instruction},
};
use common::*;
use seffaf_apartman::state::{Apartment, ProposalKind, ProposalStatus};
use solana_keypair::Keypair;
use solana_signer::Signer;

// =====================================================================
// 1. Demo senaryosu (sunumda gösterilecek akışın birebir aynısı)
// =====================================================================

#[test]
fn demo_senaryosu_bastan_sona() {
    // 5 daireli apartman kurulur ve kilitlenir.
    let mut env = TestEnv::setup(5);
    assert!(env.apartment_state().setup_locked);

    // Her daire 1.000 tTRY aidat öder -> kasada 5.000 tTRY.
    env.pay_all(1000 * TL);
    assert_eq!(env.vault_balance(), 5000 * TL);

    // Yönetici asansör bakım firmasına 1.200 tTRY'lik harcama önerisi açar.
    let supplier = Keypair::new();
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    let proposal = env.propose_payment(supplier.pubkey(), 1200 * TL);

    // 2/5 onay: para çıkmaz.
    env.votes(&proposal, &[1, 2], true);
    let anyone = env.resident(5);
    expect_err(
        env.execute(&anyone, &proposal, Some(supplier_token), None),
        "ThresholdNotReached",
    );
    assert_eq!(env.vault_balance(), 5000 * TL);

    // 3/5 onay: para otomatik olarak firmaya gider.
    env.votes(&proposal, &[3], true);
    expect_ok(env.execute(&anyone, &proposal, Some(supplier_token), None));
    assert_eq!(env.vault_balance(), 3800 * TL);
    assert_eq!(env.token_balance(&supplier_token), 1200 * TL);
    assert_eq!(env.proposal_state(&proposal).status, ProposalStatus::Executed);

    // Aynı öneri ikinci kez ödenemez.
    expect_err(
        env.execute(&anyone, &proposal, Some(supplier_token), None),
        "ProposalNotActive",
    );
    assert_eq!(env.vault_balance(), 3800 * TL);
}

// =====================================================================
// 2. Çoğunluk eşiği: payda TOPLAM daire sayısı
// =====================================================================

fn threshold_for(total_flats: u16) -> u16 {
    Apartment {
        creator: Pubkey::default(),
        manager: Pubkey::default(),
        mint: Pubkey::default(),
        vault: Pubkey::default(),
        name: String::new(),
        total_flats,
        registered_flats: 0,
        monthly_dues: 0,
        voting_period: 0,
        setup_locked: false,
        proposal_count: 0,
        bump: 0,
    }
    .approval_threshold()
}

#[test]
fn esik_yaridan_fazla() {
    assert_eq!(threshold_for(1), 1);
    assert_eq!(threshold_for(2), 2);
    assert_eq!(threshold_for(3), 2);
    assert_eq!(threshold_for(4), 3);
    assert_eq!(threshold_for(5), 3);
    assert_eq!(threshold_for(10), 6);
    assert_eq!(threshold_for(11), 6);
}

#[test]
fn dort_dairede_iki_evet_yetmez() {
    let mut env = TestEnv::setup(4);
    env.pay_all(1000 * TL);
    let supplier = Keypair::new();
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    let proposal = env.propose_payment(supplier.pubkey(), 500 * TL);

    // Tam yarı (2/4) yetmez.
    env.votes(&proposal, &[1, 2], true);
    let anyone = env.resident(4);
    expect_err(
        env.execute(&anyone, &proposal, Some(supplier_token), None),
        "ThresholdNotReached",
    );

    // 3/4 yeter.
    env.votes(&proposal, &[3], true);
    expect_ok(env.execute(&anyone, &proposal, Some(supplier_token), None));
    assert_eq!(env.token_balance(&supplier_token), 500 * TL);
}

#[test]
fn reddedilen_oneri_odenemez() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let supplier = Keypair::new();
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    let proposal = env.propose_payment(supplier.pubkey(), 1000 * TL);

    env.votes(&proposal, &[1, 2, 3], false);
    env.votes(&proposal, &[4], true);
    let anyone = env.resident(5);
    expect_err(
        env.execute(&anyone, &proposal, Some(supplier_token), None),
        "ThresholdNotReached",
    );
    assert_eq!(env.vault_balance(), 5000 * TL);
}

// =====================================================================
// 3. Sahte daire saldırısı
// =====================================================================

#[test]
fn sahte_daire_kaydedilemez() {
    let mut env = TestEnv::new(5);
    let manager = env.manager.insecure_clone();
    let fake = Keypair::new().pubkey();

    // Daire sayısını aşan numara (6. daire) reddedilir.
    expect_err(env.register_flat(&manager, 6, fake), "InvalidFlatNumber");
    // 0 numaralı daire reddedilir.
    expect_err(env.register_flat(&manager, 0, fake), "InvalidFlatNumber");

    // Aynı daire iki kez kaydedilemez.
    let owner1 = env.resident(1).pubkey();
    expect_ok(env.register_flat(&manager, 1, owner1));
    expect_err(env.register_flat(&manager, 1, fake), "already in use");

    // Tüm daireler kaydedilmeden kurulum kilitlenemez.
    expect_err(env.finalize(&manager), "FlatsNotAllRegistered");

    // Kalan daireler kaydedilip kurulum kilitlenir.
    for n in 2..=5 {
        let owner = env.resident(n).pubkey();
        expect_ok(env.register_flat(&manager, n, owner));
    }
    expect_ok(env.finalize(&manager));

    // Kilitten sonra hiçbir daire kaydı yapılamaz (önce kilit kontrol edilir).
    expect_err(env.register_flat(&manager, 6, fake), "SetupLocked");
    expect_err(env.register_flat(&manager, 3, fake), "already in use");
    assert_eq!(env.flat_state(3).owner, env.resident(3).pubkey());

    // Kurulum ikinci kez kilitlenemez (zaten kilitli).
    expect_err(env.finalize(&manager), "SetupLocked");

    let state = env.apartment_state();
    assert_eq!(state.total_flats, 5);
    assert_eq!(state.registered_flats, 5);
}

#[test]
fn daireyi_sadece_yonetici_kaydeder() {
    let mut env = TestEnv::new(3);
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), 10 * LAMPORTS).unwrap();
    expect_err(
        env.register_flat(&stranger, 1, stranger.pubkey()),
        "NotManager",
    );
    expect_err(env.finalize(&stranger), "NotManager");
}

// =====================================================================
// 4. Yönetici kasadan tek başına para çekemez
// =====================================================================

#[test]
fn yonetici_kasadan_dogrudan_para_cekemez() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let manager = env.manager.insecure_clone();
    let manager_token = env.create_token_account(&manager.pubkey(), 0);

    // Yönetici, kasadan kendi hesabına doğrudan SPL token transferi dener.
    let amount: u64 = 5000 * TL;
    let mut data = vec![3u8]; // SPL Token "Transfer" talimatı
    data.extend_from_slice(&amount.to_le_bytes());
    let steal = Instruction {
        program_id: token_program(),
        accounts: vec![
            AccountMeta::new(env.vault, false),
            AccountMeta::new(manager_token, false),
            AccountMeta::new_readonly(manager.pubkey(), true),
        ],
        data,
    };
    let res = send(&mut env.svm, &[steal], &[&manager]);
    assert!(res.is_err(), "Yonetici kasadan para cekebildi!");

    // Kasa ve yöneticinin hesabı değişmedi.
    assert_eq!(env.vault_balance(), 5000 * TL);
    assert_eq!(env.token_balance(&manager_token), 0);
}

// =====================================================================
// 5. Harcama önerisi kuralları
// =====================================================================

#[test]
fn harcama_onerisini_sadece_yonetici_acar() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let resident = env.resident(1);
    let (_, res) = env.create_proposal(
        &resident,
        ProposalKind::Payment { recipient: resident.pubkey(), amount: 100 * TL },
        RECEIPT,
        Some(1),
    );
    expect_err(res, "NotManager");
}

#[test]
fn fissiz_harcama_onerisi_reddedilir() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let manager = env.manager.insecure_clone();
    let (_, res) = env.create_proposal(
        &manager,
        ProposalKind::Payment { recipient: Keypair::new().pubkey(), amount: 100 * TL },
        [0u8; 32],
        None,
    );
    expect_err(res, "ReceiptRequired");
}

#[test]
fn kasadaki_paradan_fazla_harcama_onerilemez() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let manager = env.manager.insecure_clone();
    let (_, res) = env.create_proposal(
        &manager,
        ProposalKind::Payment { recipient: Keypair::new().pubkey(), amount: 5001 * TL },
        RECEIPT,
        None,
    );
    expect_err(res, "InsufficientVaultBalance");
}

#[test]
fn sifir_tutarli_harcama_onerilemez() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let manager = env.manager.insecure_clone();
    let (_, res) = env.create_proposal(
        &manager,
        ProposalKind::Payment { recipient: Keypair::new().pubkey(), amount: 0 },
        RECEIPT,
        None,
    );
    expect_err(res, "InvalidAmount");
}

#[test]
fn kurulum_kilitlenmeden_oneri_acilamaz() {
    let mut env = TestEnv::new(5);
    env.register_all();
    let manager = env.manager.insecure_clone();
    let (_, res) = env.create_proposal(
        &manager,
        ProposalKind::ChangeManager { new_manager: Keypair::new().pubkey() },
        [0u8; 32],
        None,
    );
    expect_err(res, "SetupNotLocked");
}

#[test]
fn para_sadece_onerideki_aliciya_gider() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let supplier = Keypair::new();
    let proposal = env.propose_payment(supplier.pubkey(), 1000 * TL);
    env.votes(&proposal, &[1, 2, 3], true);

    // Öneri onaylandıktan sonra yönetici parayı kendi hesabına yönlendirmeye çalışır.
    let manager = env.manager.insecure_clone();
    let manager_token = env.create_token_account(&manager.pubkey(), 0);
    expect_err(
        env.execute(&manager, &proposal, Some(manager_token), None),
        "RecipientMismatch",
    );
    assert_eq!(env.vault_balance(), 5000 * TL);

    // Doğru alıcıyla ödeme yapılır.
    let supplier_token = env.create_token_account(&supplier.pubkey(), 0);
    expect_ok(env.execute(&manager, &proposal, Some(supplier_token), None));
    assert_eq!(env.token_balance(&supplier_token), 1000 * TL);
}

#[test]
fn odeme_aninda_kasa_yetersizse_odeme_yapilmaz() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let a = Keypair::new();
    let b = Keypair::new();
    let a_token = env.create_token_account(&a.pubkey(), 0);
    let b_token = env.create_token_account(&b.pubkey(), 0);

    // İki öneri ayrı ayrı açılırken kasada yeterli para var (5.000).
    let p1 = env.propose_payment(a.pubkey(), 3000 * TL);
    let p2 = env.propose_payment(b.pubkey(), 3000 * TL);
    env.votes(&p1, &[1, 2, 3], true);
    env.votes(&p2, &[1, 2, 3], true);

    let anyone = env.resident(4);
    expect_ok(env.execute(&anyone, &p1, Some(a_token), None));
    // İkinci ödeme anında kasada 2.000 kaldı: ödeme reddedilir.
    expect_err(
        env.execute(&anyone, &p2, Some(b_token), None),
        "InsufficientVaultBalance",
    );
    assert_eq!(env.vault_balance(), 2000 * TL);
}

// =====================================================================
// 6. Oylama kuralları
// =====================================================================

#[test]
fn ayni_daire_iki_kez_oy_veremez() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let proposal = env.propose_payment(Keypair::new().pubkey(), 100 * TL);

    let r1 = env.resident(1);
    expect_ok(env.vote(&r1, &proposal, 1, true));
    expect_err(env.vote(&r1, &proposal, 1, true), "already in use");
    expect_err(env.vote(&r1, &proposal, 1, false), "already in use");
    assert_eq!(env.proposal_state(&proposal).yes_votes, 1);
    assert_eq!(env.proposal_state(&proposal).no_votes, 0);
}

#[test]
fn baskasinin_dairesi_adina_oy_verilemez() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let proposal = env.propose_payment(Keypair::new().pubkey(), 100 * TL);

    // 1. dairenin sahibi, 2. daire adına oy vermeye çalışır.
    let r1 = env.resident(1);
    expect_err(env.vote(&r1, &proposal, 2, true), "NotFlatOwner");

    // Yönetici (daire sahibi değil) oy veremez.
    let manager = env.manager.insecure_clone();
    expect_err(env.vote(&manager, &proposal, 3, true), "NotFlatOwner");
    assert_eq!(env.proposal_state(&proposal).yes_votes, 0);
}

#[test]
fn aidatini_odemeyen_daire_de_oy_verebilir() {
    let mut env = TestEnv::setup(3);
    let r1 = env.resident(1);
    expect_ok(env.pay_dues(&r1, 1, 3000 * TL));
    let proposal = env.propose_payment(Keypair::new().pubkey(), 100 * TL);

    // 2. daire hiç aidat ödemedi ama oy hakkı mülkiyetten gelir.
    let r2 = env.resident(2);
    expect_ok(env.vote(&r2, &proposal, 2, true));
}

// =====================================================================
// 7. Süre ve iptal
// =====================================================================

#[test]
fn suresi_dolan_oneriye_oy_verilemez_ve_kapatilir() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let proposal = env.propose_payment(Keypair::new().pubkey(), 100 * TL);
    env.votes(&proposal, &[1], true);

    // Süre dolmadan, öneriyi açmayan biri kapatamaz.
    let r2 = env.resident(2);
    expect_err(env.cancel(&r2, &proposal), "CannotCancel");

    // Süre dolar.
    env.warp(VOTING_PERIOD + 1);
    expect_err(env.vote(&r2, &proposal, 2, true), "VotingClosed");

    // Süresi dolmuş ve eşiğe ulaşamamış öneriyi herkes kapatabilir.
    expect_ok(env.cancel(&r2, &proposal));
    assert_eq!(env.proposal_state(&proposal).status, ProposalStatus::Cancelled);

    // Kapatılan öneri uygulanamaz.
    let token = env.create_token_account(&r2.pubkey(), 0);
    expect_err(env.execute(&r2, &proposal, Some(token), None), "ProposalNotActive");
}

#[test]
fn oneriyi_acan_geri_cekebilir() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let proposal = env.propose_payment(Keypair::new().pubkey(), 100 * TL);
    let manager = env.manager.insecure_clone();
    expect_ok(env.cancel(&manager, &proposal));
    assert_eq!(env.proposal_state(&proposal).status, ProposalStatus::Cancelled);

    let r1 = env.resident(1);
    expect_err(env.vote(&r1, &proposal, 1, true), "ProposalNotActive");
}

// =====================================================================
// 8. Cüzdan ve yönetici değişikliği yalnızca oylamayla
// =====================================================================

#[test]
fn cuzdan_degisikligi_oylamayla_yapilir() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);

    // 2. dairenin sahibi telefonunu kaybetti; 1. daire sahibi değişiklik önerir.
    let new_wallet = Keypair::new();
    env.svm.airdrop(&new_wallet.pubkey(), 10 * LAMPORTS).unwrap();
    let r1 = env.resident(1);
    let (proposal, res) = env.create_proposal(
        &r1,
        ProposalKind::ChangeWallet { flat_no: 2, new_owner: new_wallet.pubkey() },
        [0u8; 32],
        Some(1),
    );
    expect_ok(res);
    env.votes(&proposal, &[1, 3, 4], true);

    // Hedef daire hesabı verilmezse uygulanamaz.
    expect_err(env.execute(&r1, &proposal, None, None), "MissingAccount");
    // Yanlış daire hesabıyla uygulanamaz.
    expect_err(env.execute(&r1, &proposal, None, Some(3)), "AccountMismatch");
    expect_ok(env.execute(&r1, &proposal, None, Some(2)));
    assert_eq!(env.flat_state(2).owner, new_wallet.pubkey());

    // Yeni bir öneride eski cüzdan artık oy veremez, yenisi verebilir.
    let p2 = env.propose_payment(Keypair::new().pubkey(), 100 * TL);
    let old = env.resident(2);
    expect_err(env.vote(&old, &p2, 2, true), "NotFlatOwner");
    expect_ok(env.vote(&new_wallet, &p2, 2, true));
}

#[test]
fn daire_sahibi_olmayan_degisiklik_oneremez() {
    let mut env = TestEnv::setup(5);
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), 10 * LAMPORTS).unwrap();
    let (_, res) = env.create_proposal(
        &stranger,
        ProposalKind::ChangeManager { new_manager: stranger.pubkey() },
        [0u8; 32],
        None,
    );
    expect_err(res, "NotAuthorized");

    // Başkasının daire hesabını göstererek de olmaz.
    let (_, res) = env.create_proposal(
        &stranger,
        ProposalKind::ChangeManager { new_manager: stranger.pubkey() },
        [0u8; 32],
        Some(1),
    );
    expect_err(res, "NotAuthorized");
}

#[test]
fn yonetici_degisikligi_oylamayla_yapilir() {
    let mut env = TestEnv::setup(5);
    env.pay_all(1000 * TL);
    let new_manager = Keypair::new();
    env.svm.airdrop(&new_manager.pubkey(), 10 * LAMPORTS).unwrap();

    let r1 = env.resident(1);
    let (proposal, res) = env.create_proposal(
        &r1,
        ProposalKind::ChangeManager { new_manager: new_manager.pubkey() },
        [0u8; 32],
        Some(1),
    );
    expect_ok(res);
    env.votes(&proposal, &[1, 2, 3], true);
    expect_ok(env.execute(&r1, &proposal, None, None));
    assert_eq!(env.apartment_state().manager, new_manager.pubkey());

    // Eski yönetici artık harcama öneremez, yenisi önerebilir.
    let old_manager = env.manager.insecure_clone();
    let (_, res) = env.create_proposal(
        &old_manager,
        ProposalKind::Payment { recipient: old_manager.pubkey(), amount: 100 * TL },
        RECEIPT,
        None,
    );
    expect_err(res, "NotManager");

    let (_, res) = env.create_proposal(
        &new_manager,
        ProposalKind::Payment { recipient: Keypair::new().pubkey(), amount: 100 * TL },
        RECEIPT,
        None,
    );
    expect_ok(res);
}

// =====================================================================
// 9. Aidat kaydı
// =====================================================================

#[test]
fn aidat_odemesi_daireye_islenir() {
    let mut env = TestEnv::setup(3);
    let r1 = env.resident(1);
    expect_ok(env.pay_dues(&r1, 1, 1000 * TL));
    expect_ok(env.pay_dues(&r1, 1, 500 * TL));
    assert_eq!(env.flat_state(1).total_paid, 1500 * TL);
    assert_eq!(env.flat_state(2).total_paid, 0);
    assert_eq!(env.vault_balance(), 1500 * TL);

    // Başkası (ör. ev sahibi) 2. daire adına ödeyebilir.
    let landlord = Keypair::new();
    env.svm.airdrop(&landlord.pubkey(), 10 * LAMPORTS).unwrap();
    expect_ok(env.pay_dues(&landlord, 2, 1000 * TL));
    assert_eq!(env.flat_state(2).total_paid, 1000 * TL);

    // Sıfır tutarlı ödeme reddedilir.
    expect_err(env.pay_dues(&r1, 1, 0), "InvalidAmount");
}
