# Şeffaf Apartman: Proje Planı

**Dev3pack Global Hackathon · 27–29 Kasım 2026 · Superteam Türkiye**

## 1. Temel Fikir

**Sorun:** Apartmanlarda en sık yaşanan tartışma: "Aidat nereye gitti?"

**Çözüm:** Aidatlar yöneticinin hesabına değil, Solana'daki ortak bir akıllı kasaya gider. Kasadan para çıkması için dairelerin yarısından fazlasının onayı gerekir. Fişleri yapay zekâ okur. Her ödeme ve harcama zincirde kayıtlıdır ve herkes kendisi kontrol edebilir.

## 2. Hackathon Bağlamı

Proje, Superteam Türkiye ve Dev3pack'in düzenlediği **Dev3pack Global Hackathon** (dünyanın en büyük Solana üniversite hackathonu) için geliştirilecek. Ana merkez Bursa BASE3 Hub. Build Station'lar Beykent Üniversitesi ve GTÜ'de, katılım online da mümkün.

| Tarih | Etkinlik |
|---|---|
| 27–29 Kasım | Dev3pack Global Hackathon: geliştirme ve proje teslimi |
| Açıklanacak | Demo Day: proje sunumları ve geri bildirim |

**Hedeflenebilecek ödüller:**
- **En iyi Solana projesi:** 10.000 USD üzeri (global). Ana hedef.
- **Türkiye'ye özel kategori ödülleri:** 500 USD. Yerel bir soruna çözüm getirdiği için güçlü aday.
- **En iyi Solana Mobile uygulaması:** Seeker telefon. Bunun için Android uygulaması gerekir.
- **Başarılı takımlar:** Bridge Accelerator.

**Katılım adımları (bugün yapılacaklar):**
1. **Global hackathon kaydı:** proje teslimi için zorunlu.
2. **En yakın HUB'a katıl** (Bursa BASE3 Hub, Beykent veya GTÜ Build Station). **AI kredileri HUB üzerinden veriliyor.**
3. **Telegram kanalına katıl:** mentorluk ve teknik destek için.
4. **Jüri kriterlerini ve teslim formatını öğren:** nasıl puanlanıyor, video süresi, sunum ve repo şartları.
5. **Kullanıcı görüşmesi:** 3–5 komşu veya yöneticiyle kısa sohbet (bölüm 9).
6. **Kaçırılan eğitim kayıtları:** özellikle 21 ve 25 Kasım oturumları. https://drive.google.com/file/d/1SQZG9tUNQaZ65xBGgrRManMDPHMkt-XL/view

> **Unutma:** Kayıt olmadan proje teslim edilemez. HUB'a katılmadan AI kredisi alınamaz.

**Neden güçlü bir hackathon projesi?** Herkesin yaşadığı, Türkiye'ye özgü ve anlatması kolay bir sorun çözüyor. Solana'yı süs olarak değil, güvenin kaynağı olarak kullanıyor. AI gerçek bir işe yarıyor. Demosu canlı ve kısa sürede anlaşılır.

## 3. Kullanıcılar ve Yetkileri

| Rol | Yapabildikleri |
|---|---|
| Yönetici | Fiş yükler, harcama önerisi oluşturur, aidat dönemi başlatır |
| Daire sakini | Aidat öder, önerileri görür, onay ya da ret verir. Cüzdan veya yönetici değişikliği önerebilir |
| Herkes (denetçi) | Kasa bakiyesini ve işlem geçmişini Solana Explorer'dan kontrol eder |

## 4. Sistem Mimarisi

```
[Mobil/Web Uygulama]  -->  [Backend API]  -->  [Yapay Zekâ: Fiş Okuma]
        |
        v
   [Cüzdan (Phantom)]  -->  [Solana Akıllı Kontrat (Anchor)]  -->  [Ortak Kasa (PDA)]
```

### a) Akıllı Kontrat (Rust + Anchor)

Hesaplar:
- **Apartment:** yönetici adresi, **sabit toplam daire sayısı**, aylık aidat, kasa adresi, kurulum kilidi
- **Flat (Daire):** daire no, sakin cüzdanı, aidat ödeme durumu
- **Proposal (Öneri):** tür, tutar, alıcı adresi, fiş hash'i, açıklama, evet/hayır sayısı, son tarih, durum
- **Vote:** daire ve öneri başına bir kayıt. Aynı dairenin iki kez oy vermesini engeller.

**Öneri türleri** (kasadan çıkan ve kuralları değiştiren her şey aynı oylamadan geçer):
- **Harcama** (`Payment`): fişe dayalı ödeme. Yalnızca yönetici açar.
- **Cüzdan değişikliği** (`ChangeWallet`): telefon kaybı veya daire el değiştirmesi. Herhangi bir sakin açar.
- **Yönetici değişikliği** (`ChangeManager`): yeni yönetici seçimi. Herhangi bir sakin açar.

| Fonksiyon | Görevi |
|---|---|
| `init_apartment` | Apartmanı ve kasayı oluşturur. Toplam daire sayısı burada sabitlenir |
| `register_flat` | Daireyi cüzdana bağlar. Yalnızca kurulumda, her daire için bir kez |
| `finalize_setup` | Kurulumu kilitler. Sonrasında değişiklikler yalnızca oylamayla |
| `pay_dues` | Aidatı (tUSDC) kasaya yatırır |
| `create_proposal` | Öneri açar. Harcamada fiş hash'i zorunlu |
| `vote` | Sakin onay ya da ret verir. Daire başına tek oy |
| `execute_proposal` | Evet oyları toplam daire sayısının yarısını geçince uygulanır ve kilitlenir |
| `cancel_proposal` | Süresi dolan veya geri çekilen öneri kapanır |

**Kontrat kuralları (testlerde tek tek denenecek):**

| Soru | Karar |
|---|---|
| "Yarıdan fazla" kaç? | `floor(n/2) + 1`. 4 dairede 3, 5 dairede 3, 10 dairede 6. Payda toplam daire sayısı |
| Aidatını ödemeyen daire oy verebilir mi? | Evet. Oy hakkı mülkiyetten gelir |
| Kiracı mı, ev sahibi mi? | MVP'de daire başına tek cüzdan, kimin olacağı daire içinde belirlenir |
| Tutar kasadaki paradan fazlaysa? | Öneri açılamaz, ödeme anında da kontrol edilir |
| Aynı öneri iki kez ödenebilir mi? | Hayır, uygulandıktan sonra kilitlenir |
| Süresi dolan öneri? | Oylanamaz ve uygulanamaz |
| Yönetici tek başına para çekebilir mi? | Hayır. Kasa PDA, tek yol oylanmış öneri |

### b) Yapay Zekâ ile Fiş Okuma

- Fiş fotoğrafı vision modeline (ör. Claude) gönderilir. Firma, tarih, tutar, KDV, kalemler ve kategori JSON olarak çıkar.
- Şüphe uyarıları: tutar çok yüksek, tarih eski, okunaksız, aynı fiş daha önce yüklenmiş.
- Fiş görselinin SHA-256 hash'i zincire yazılır.
- **Yedek:** AI çalışmazsa fiş bilgileri elle girilir.

> **Fark yaratan özellik: e-Arşiv karekod doğrulaması.** Hash, fişin sonradan değiştirilmediğini kanıtlar, gerçek olduğunu kanıtlamaz. e-Arşiv faturalardaki karekod çözülüp bilgiler (VKN, tutar, tarih) AI'ın okuduklarıyla karşılaştırılırsa sahte fiş riski büyük ölçüde azalır. Zaman kalırsa eklenir, kalmazsa yol haritasına yazılır.

### c) Uygulama
- Ana sayfa, öneriler, geçmiş (Explorer linkleri), raporlar

### d) Backend
- Hackathon'da Next.js API route'ları, sonrası Node.js + Helius

## 5. Güvenlik: Kötüye Kullanım Senaryoları

| Saldırı | Ne olur? | Çözüm |
|---|---|---|
| **Sahte daire** (en kritik) | Yönetici sahte daireler kaydedip çoğunluğu alır | Daire sayısı sabit, kayıt yalnızca kurulumda, sonra her değişiklik oylamayla |
| **Parayı kendine gönderme** | Alıcı adresi yöneticinin cüzdanı | Alıcı açıkça gösterilir, yöneticinin adresiyse uyarı. İleride onaylı firma listesi |
| **Sahte fiş** | Gerçek olmayan fişle öneri | Sakinler reddeder, AI uyarır, e-Arşiv doğrulaması |
| **Fişi sonradan değiştirme** | Başka fiş gösterilir | Hash eşleşmez |
| **Çift ödeme** | Aynı öneri iki kez | Durum kilitlenir |
| **Çift oy** | Bir daire iki oy | Vote PDA tek, ikinci oy reddedilir |

> **Demoda göster:** yöneticinin kasadan tek başına para çekmeye çalıştığı ve kontratın reddettiği an.

## 6. Önemli Tasarım Kararları

| Konu | Hackathon (3 gün) | Sonrası (ürün) |
|---|---|---|
| Para birimi | Devnet'te test token (tUSDC) | Gerçek USDC veya hibrit |
| Cüzdan | Phantom (devnet) | Gömülü cüzdan (Privy / Web3Auth) |
| İşlem ücretleri | Devnet airdrop | Fee payer |
| Platform | Web (Next.js) | Solana Mobile (Android) |
| Fiş depolama | Basit depolama + zincirde hash | IPFS / Arweave |
| Bildirim | Yok | Push / SMS |

| Konu | Kural |
|---|---|
| Oy ağırlığı | 1 daire = 1 oy. İleride arsa payı |
| Acil durum | Küçük harcamalar için aylık limitli hızlı harcama |
| Gizlilik (KVKK) | Zincire isim yazılmaz, fiş zincir dışında |
| Süre | Öneri başına ör. 72 saat |

## 7. İş Modeli ve Rekabet

**Rakipler:** Türkiye'de apartman yönetim uygulamaları var (ör. Apsiyon). Kayıt tutuyorlar ama kayıtları ve parayı yine yönetici kontrol ediyor.

> **Fark:** "Diğer uygulamalar yöneticinin ne yaptığını kaydeder. Şeffaf Apartman'da yönetici, sakinlerin çoğunluğu onaylamadan hiçbir şey yapamaz. Kuralları kod uygular."

| Model | Nasıl çalışır? | Not |
|---|---|---|
| Daire başına abonelik | Küçük aylık ücret, aidatla birlikte | Ana model |
| Yönetim şirketlerine lisans | Profesyonel yönetim şirketleri kullanır | Şeffaflık onlar için pazarlama avantajı |
| Kasa getirisi (ileride) | Birikmiş aidatın güvenli araçlarda değerlendirilmesi | Yasal çerçeve netleşmeden sadece fikir |

**Pazar büyüklüğü:** TÜİK verisiyle kaynaklı bir rakam gösterilmeli.

## 8. Hackathon Yol Haritası (3 gün)

| Ne zaman | Kontrat / Solana | AI + Arayüz | Gün sonu |
|---|---|---|---|
| Bugün (26 Kas) | Rust, Solana CLI, Anchor kurulumu, devnet cüzdanı | Next.js iskeleti, Phantom, HUB'dan AI kredisi, kullanıcı görüşmesi | Kayıt + HUB tamam, jüri kriterleri okundu, ortam hazır |
| Gün 1 (27 Kas) | Tüm fonksiyonlar + kurulum kilidi + testler (kurallar tablosu, sahte daire, çift oy). tUSDC. Deploy | Fiş okuma endpoint'i | Kontrat devnet'te, testler geçiyor |
| Gün 2 (28 Kas) | Demo seed script'i | Tüm ekranlar + elle giriş + alıcı uyarısı, uçtan uca | Demo baştan sona çalışıyor |
| Gün 3 (29 Kas) | Hata düzeltme, yerel validator yedeği | Cila, önce demo videosu, sonra README ve sunum | Teslim |

**MVP:** aidat yatırma, fişten öneri, oylama, %50+ onayla ödeme, kurulum kilidi (sahte daire koruması), Explorer linkleri.

**Zaman kalırsa (öncelik sırasıyla):** e-Arşiv karekod doğrulaması, şüphe uyarıları arayüzde, cüzdan/yönetici değişikliği önerileri, kategori grafiği, acil harcama limiti.

**Yapılmayacak:** bildirimler, gömülü cüzdan, arsa payı, TL entegrasyonu, onaylı firma listesi.

**Teslim kontrol listesi:**
- [ ] Global hackathon kaydı + HUB katılımı
- [ ] Public GitHub reposu + README
- [ ] Demo videosu (format şartı kontrol edilecek)
- [ ] Sunum (bölüm 9)
- [ ] Devnet'te canlı link
- [ ] Jüri kriterleri ve teslim formatı kontrol edildi

**Takım önerisi (3–4 kişi):** kontrat / önyüz + cüzdan / AI + backend / tasarım + sunum + video.

## 9. Sunum Planı

**Kullanıcı doğrulaması:** 3–5 kişiye sorulacak: "Aidat konusunda tartışma yaşadınız mı?", "Giderlerin nereye gittiğini biliyor musunuz?", "Böyle bir uygulamayı kullanır mıydınız?"

| # | Slayt | İçerik |
|---|---|---|
| 1 | Sorun | "Aidat nereye gitti?" |
| 2 | Kullanıcı görüşmeleri | Rakamlar ve alıntılar |
| 3 | Çözüm | Tek cümlede |
| 4 | Canlı demo | Bölüm 11 |
| 5 | Neden Solana? | Anahtarsız kasa, kod kuralları, açık kayıt, düşük ücret |
| 6 | Güvenlik | Saldırılar ve engellenmesi |
| 7 | Rakiplerden farkı | "Kaydetmek değil, zorlamak" |
| 8 | İş modeli | Abonelik, lisans |
| 9 | Yol haritası | e-Arşiv, gömülü cüzdan, Solana Mobile, hibrit TL |
| 10 | Ekip | Kim ne yaptı |

## 10. Riskler, Olası Sorular ve B Planları

1. **"Türkiye'de kripto ile ödeme yasak değil mi?"** Prototip devnet'te. Gerçekte hibrit model: para bankada, zincir kayıt ve onay katmanı.
2. **"Yönetici sahte fiş yüklerse?"** Sakinler reddeder, AI uyarır, hash değişmez.
3. **"Sakinler oy vermezse?"** Hatırlatmalar, hızlı harcama limiti, vekâlet.
4. **"Firmanın cüzdanı yoksa?"** Ödeme cüzdanına gönderilir, banka dekontu yüklenir.
5. **"Yönetici sahte daire kaydederse?"** Daire sayısı sabit, kurulum kilitli.
6. **"Kat Mülkiyeti Kanunu ile uyumlu mu?"** Kurulun yerini almaz, kararlarını şeffaf ve denetlenebilir kılar.

| Risk | B planı |
|---|---|
| AI kredisi gelmez | Elle giriş |
| Canlı demo bozulur | Kayıtlı demo videosu |
| Devnet çalışmaz | `solana-test-validator` ile yerel yedek |
| Zaman yetmez | MVP listesine dön |
| Anchor Windows'ta sorun çıkarır | WSL, olmazsa Solana Playground |

## 11. Demo Senaryosu (2–3 dakika)

1. 5 dairelik apartman kurulur ve kilitlenir. Aidatlar yatar, kasada 5.000 tUSDC.
2. **Saldırı denemesi:** yönetici 6. daire eklemeye ve kasadan doğrudan para çekmeye çalışır, kontrat ikisini de reddeder.
3. Asansör bakım fişi çekilir, AI "Asansör Bakım, 1.200 TL" çıkarır.
4. 2/5 onayda para çıkmaz, 3/5 onayda otomatik gönderilir.
5. Solana Explorer'da işlem gösterilir: "Aidat nereye gitti? İşte burada."

## 12. Teknoloji Özeti

| Katman | Teknoloji |
|---|---|
| Blokzincir | Solana (devnet), Rust + Anchor, SPL Token (tUSDC) |
| Önyüz | Next.js. Sonrası: React Native / Solana Mobile |
| Cüzdan | Phantom, Wallet Adapter. Sonrası: Privy |
| Yapay zekâ | Claude vision API |
| Backend | Next.js API route'ları. Sonrası: Node.js + Helius |
