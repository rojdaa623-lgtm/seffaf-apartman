# Şeffaf Apartman — Transparent Apartment Dues on Solana

**Şeffaf Apartman lets the residents of an apartment building approve every payment from their shared dues, so the manager can't spend alone.**

> **"Where did our dues go?"** — the most common argument in Turkish apartment buildings.
> Dues go into an on-chain vault that **no single person can open**. Money leaves only when a **majority of flats** approves a receipt-backed proposal.

**Dev3pack Global Hackathon · Superteam Türkiye · 27–29 Nov 2026 · Team: Rojda (solo)**

[![CI](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/workflows/ci.yml/badge.svg)](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/workflows/ci.yml) · License: MIT

| | |
|---|---|
| Live demo | https://seffaf-apartman.vercel.app |
| Program (devnet) | [`GdXMRqP1fFbgaLWX7a9pmXtZJvumWGK6vngRn2B5U9UV`](https://explorer.solana.com/address/GdXMRqP1fFbgaLWX7a9pmXtZJvumWGK6vngRn2B5U9UV?cluster=devnet) |
| Vault address | One per building: the token account at PDA `["vault", apartment]`. Each demo setup creates a new building, so the demo shows its vault address (with an Explorer link) in the *Shared vault* panel |
| Pitch deck | [docs/Seffaf-Apartman-Pitch-EN.pdf](docs/Seffaf-Apartman-Pitch-EN.pdf) |
| Demo video | https://youtu.be/MWb2mLrNw9E |

---

## The problem

Turkey has millions of apartment buildings run by a volunteer or paid manager (*yönetici*) who collects monthly dues (*aidat*) into their own bank account. Residents see a spreadsheet at best. Disputes about spending are routine, and existing management apps (e.g. Apsiyon) only **record** what the manager did — the manager still controls both the money and the records.

## The solution

| Today | Şeffaf Apartman |
|---|---|
| Dues go to the manager's account | Dues go to a vault owned by a **program-derived address (PDA)** — nobody holds its key |
| Manager spends, then reports | Manager **proposes** a payment with a receipt; flats vote |
| Records can be edited | Every payment, vote and receipt hash is on-chain and verifiable on Solana Explorer |
| Receipts are paper in a drawer | The invoice's **e-Arşiv QR code is checked** (tax id, totals, date, reuse) and its SHA-256 is locked on-chain. Optional AI reading (switched off on the public demo) can extract vendor, amount and VAT |

> Other apps record what the manager does. Here, the manager **cannot** do anything without majority approval. The rules are enforced by code, not trust.

---

## How it works

```mermaid
flowchart LR
  subgraph Residents
    R1["Flat 1..6<br/>own wallet (Phantom) or demo key"]
  end
  M["Manager"]
  subgraph Program["Solana program GdXM…U9UV (Anchor)"]
    A["Apartment PDA<br/>rules, threshold, manager"]
    F["Flat PDAs<br/>owner wallet, total_paid"]
    P["Proposal PDAs<br/>kind, receipt_hash, votes"]
    V["VoteRecord PDAs<br/>one per flat per proposal"]
    VA[("Vault token account<br/>owner = Apartment PDA")]
  end
  S["Supplier"]
  R1 -- "pay_dues" --> VA
  M -- "create_proposal + receipt SHA-256" --> P
  R1 -- "cast_vote (signed by the flat's wallet)" --> V
  V --> P
  P -- "execute_proposal: only if yes ≥ ⌊n/2⌋+1" --> VA
  VA -- "transfer signed by PDA seeds" --> S
  subgraph Web["Next.js app (Vercel)"]
    UI["/demo · /demo/manager · /demo/resident"]
    SP["/api/sponsor: pays every fee (allow-listed)"]
    AI["/api/receipt: optional AI reading (off on the public demo)"]
    DB[("Neon: receipt files by hash")]
  end
  UI -. "user signs in wallet" .-> SP
  SP -. "fee payer" .-> Program
  UI --> AI --> DB
```

The same flow in plain text:

```
 Resident wallets ──pay_dues──▶ ┌──────────────────────────┐
                                │  Vault (SPL token acct)  │
                                │  owner = Apartment PDA   │
                                └────────────┬─────────────┘
                                             │ transfer_checked, signed by PDA seeds
 Manager ──create_proposal(receipt_hash)──▶ Proposal ──▶ only if yes_votes ≥ ⌊n/2⌋+1
                                             ▲
 Flat owners ──cast_vote (1 flat = 1 vote)───┘

 Receipt photo ──▶ e-Arşiv QR checks in the browser
              └──▶ /api/receipt (optional AI reading) ──▶ structured JSON + warnings
              └──▶ SHA-256 hash ──▶ stored on-chain in the Proposal
                              └──▶ receipt file (accepted only if its SHA-256 matches) + server-written AI reading in Neon
```

## Why Solana

- **A vault no person controls.** The vault is a token account owned by a program-derived address. Only the program can sign a payout, and only under its rules; there is no key the manager could hold or lose.
- **Every vote is a signature.** A vote is a transaction signed by the flat's own wallet and stored as its own `VoteRecord` account, so it can't be forged, repeated or edited.
- **Cheap and fast enough for every action.** Fees are a fraction of a cent and confirmation takes seconds, so each dues payment and vote can be its own on-chain record. The demo goes further: a sponsor pays every fee, so users pay nothing.
- **Publicly verifiable.** Residents, auditors or a court can check the vault, the flats and the votes on Solana Explorer without asking the manager.

### Repository layout

```
anchor/programs/seffaf_apartman/   Solana program (Rust, Anchor 1.2.2)
  src/instructions/                one file per instruction
  src/state.rs                     account definitions
  tests/                           32 LiteSVM tests (test_seffaf_apartman.rs, test_attacks.rs, test_isolation_scale.rs)
app/                               Next.js 16 web app
  src/app/page.tsx                 landing page (problem, how it works, security, FAQ)
  src/components/Dashboard.tsx     live demo: /demo (setup + connect), /demo/manager, /demo/resident; vault and flats panel, proposals, votes
  src/lib/sampleReceipt.ts         generates genuine and tampered sample e-Arşiv receipts (real QR codes)
  src/lib/einvoice.ts              e-invoice QR decoding and checks (VKN/TCKN checksum, totals, ETTN reuse)
  src/lib/solana.ts, demo.ts       client, PDAs, one-click demo setup
  src/app/api/receipt/             optional AI receipt reading (Claude vision, structured output); off without ANTHROPIC_API_KEY
  src/app/api/receipts/            off-chain receipt store (Neon Postgres)
  src/app/api/fund/                devnet sponsor wallet: funds the demo manager's rent at setup
  src/app/api/sponsor/             gasless transactions: the sponsor co-signs as fee payer (strict allow-list)
  src/lib/wallets.ts, sponsor.ts   wallet detection (Wallet Standard), demo accounts, fee-sponsored sending
scripts/sponsor_attack_tests.py    7 malicious transactions against the live /api/sponsor
scripts/dev.sh                     local validator (program preloaded) + dev server
.devcontainer/, docker-compose.yml reproducible toolchain (Rust, Solana, Anchor, Node)
```

---

## Smart contract

### Accounts (all PDAs)

| Account | Seeds | Purpose |
|---|---|---|
| `Apartment` | `["apartment", creator]` | manager, token mint, vault, **fixed** `total_flats`, dues, voting period, `setup_locked` |
| Vault | `["vault", apartment]` | SPL token account whose authority is the `Apartment` PDA |
| `Flat` | `["flat", apartment, flat_no]` | wallet that votes for this flat, total dues paid |
| `Proposal` | `["proposal", apartment, id]` | kind, receipt SHA-256, description, yes/no counts, deadline, status |
| `VoteRecord` | `["vote", proposal, flat_no]` | one per flat per proposal → double voting is impossible by construction |

### Instructions

| Instruction | Who | What |
|---|---|---|
| `init_apartment` | creator | Creates apartment + vault, fixes the total number of flats |
| `register_flat` | manager | Binds a flat number to a wallet — **only before setup is locked** |
| `finalize_setup` | manager | Locks setup; requires all flats registered. After this, changes only via vote |
| `pay_dues` | anyone | Pays dues into the vault on behalf of a flat |
| `create_proposal` | manager / flat owner | `Payment` (manager only, receipt hash required), `ChangeWallet`, `ChangeManager` |
| `cast_vote` | flat owner | Approve / reject, one vote per flat |
| `execute_proposal` | anyone | Executes if threshold reached; status is locked **before** the transfer |
| `cancel_proposal` | proposer / anyone after expiry | Withdraws or closes a failed proposal |

### Governance rules

- **Threshold:** `floor(total_flats / 2) + 1` yes votes. The denominator is **all flats**, not votes cast — 2 of 4 is not enough, 3 of 5 is.
- **Vote right comes from ownership**, not payment: a flat behind on dues can still vote.
- **Everything that moves money or changes the rules is a proposal** — payments, a resident's lost phone (`ChangeWallet`), electing a new manager (`ChangeManager`).
- **Recipient is fixed in the proposal.** At execution, the destination token account's owner must equal the approved recipient.
- **Vault balance is checked twice:** at proposal creation and again at execution.

### Threat model

| Attack | Defence | Test |
|---|---|---|
| Manager registers fake flats to win votes | `total_flats` fixed at init; registration closed after `finalize_setup`; flat numbers bounded `1..=total_flats`; each flat PDA can exist once | `fake_flat_cannot_be_registered` |
| Manager withdraws directly from the vault | Vault authority is a PDA; only `execute_proposal` can sign | `manager_cannot_withdraw_from_vault_directly` |
| Approved payment redirected to manager | `recipient_token.owner == proposal.recipient` | `money_only_goes_to_proposed_recipient` |
| Same proposal paid twice | Status set to `Executed` before CPI | `demo_scenario_end_to_end` |
| One flat votes twice | `VoteRecord` PDA per (proposal, flat) | `same_flat_cannot_vote_twice` |
| Voting for someone else's flat | Signer must equal `flat.owner` | `cannot_vote_for_someone_elses_flat` |
| Spending without a receipt | `Payment` requires non-zero `receipt_hash` | `payment_proposal_without_receipt_is_rejected` |
| Receipt swapped after approval | SHA-256 of the receipt file is stored on-chain; the server only accepts a file with that hash; every voter's browser downloads and re-hashes it, and approval is blocked on a mismatch | — |
| Same receipt submitted twice | The app blocks a reused image hash, a reused e-invoice ETTN, and (with AI) the same printed receipt number + date + total, which catches re-photographed receipts; without AI it warns when an open proposal already asks the same amount for the same recipient. Approval is disabled on confirmed duplicates. **Known gap:** the program itself does not yet enforce uniqueness, and receipts without an e-invoice QR can only be compared by image hash. Planned: a receipt PDA seeded by the ETTN/hash | — |
| Fake or altered receipt | e-Arşiv QR checks: tax-id checksum, totals, date, invoice number, requested amount vs. invoice; AI warnings when AI reading is on. Not yet confirmed with GİB | — |
| Overspending / two proposals draining the vault | Balance check at create **and** execute | `payment_fails_if_vault_is_short_at_execution` |
| Old wallet keeps voting after a lost phone | `ChangeWallet` via vote; old key rejected afterwards | `wallet_change_requires_vote` |

### Language of on-chain messages

The program deployed on devnet logs and returns its error messages in Turkish (e.g. `#[msg("Bu islemi yalnizca yonetici yapabilir")]` in `error.rs`), because it was first written for Turkish buildings. The source here is kept identical to the deployed binary so the two can be compared. The web app maps every error code to English (`PROGRAM_ERRORS` in `app/src/lib/solana.ts`), so users never see the Turkish text. Redeploying with English messages needs about 3–4 devnet SOL for the program account.

### Tests

32 tests run against the compiled program in [LiteSVM](https://github.com/LiteSVM/litesvm) (`anchor/programs/seffaf_apartman/tests/`), including time travel for deadline tests. GitHub Actions builds the program (`cargo build-sbf`) and runs them on every push ([CI](.github/workflows/ci.yml)):

```
demo_scenario_end_to_end                          full demo: 5 flats, 2/5 fails, 3/5 pays, no double pay
threshold_is_more_than_half                       threshold for 1..10 flats
two_yes_of_four_flats_is_not_enough               exactly half is not a majority
rejected_proposal_cannot_be_paid                  rejected proposal cannot execute
fake_flat_cannot_be_registered                    fake-flat attack
only_manager_registers_flats
manager_cannot_withdraw_from_vault_directly       manager rug-pull attempt
only_manager_opens_payment_proposals
payment_proposal_without_receipt_is_rejected
cannot_propose_more_than_vault_balance
cannot_propose_zero_amount_payment
no_proposals_before_setup_is_locked
money_only_goes_to_proposed_recipient
payment_fails_if_vault_is_short_at_execution
same_flat_cannot_vote_twice
cannot_vote_for_someone_elses_flat
flat_with_unpaid_dues_can_still_vote
expired_proposal_rejects_votes_and_can_be_closed
proposer_can_withdraw_proposal
wallet_change_requires_vote
non_owner_cannot_propose_changes
manager_change_requires_vote
dues_payment_is_recorded_on_flat
six_flats_need_four_approvals                     test_attacks.rs: 3/6 can't pay, 4/6 pays
flat_owner_cannot_take_over_another_flat_alone    test_attacks.rs
known_gap_same_receipt_hash_is_not_blocked_on_chain   test_attacks.rs: documents a known gap
resident_of_another_building_cannot_vote          test_isolation_scale.rs
manager_cannot_reach_another_buildings_vault      test_isolation_scale.rs
concurrent_proposals_are_independent              test_isolation_scale.rs: 5 open proposals at once
building_with_20_flats / _50_flats / _100_flats   test_isolation_scale.rs: majority rule at scale
```

### Security tests

Results of the attack scenarios we test. **PASS** means an automated test tried the attack and it was refused, with the evidence linked. Anything not covered by a test is marked as such and is **not** claimed to be safe.

| Attack | How it is tested | Result |
|---|---|---|
| Manager withdraws from the vault directly | `manager_cannot_withdraw_from_vault_directly` (LiteSVM): the manager signs an SPL transfer out of the vault | **PASS**: rejected, the vault is owned by the program's PDA ([CI run](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/runs/46200306317/job/141150772593)) |
| Payment without 4 of 6 approvals | `six_flats_need_four_approvals`: 3/6 → `ThresholdNotReached`, 4/6 → paid; also `two_yes_of_four_flats_is_not_enough`, `demo_scenario_end_to_end`, `rejected_proposal_cannot_be_paid` | **PASS** ([CI run](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/runs/46200306317/job/141150772593)) |
| A flat votes twice | `same_flat_cannot_vote_twice`: the second `VoteRecord` PDA can't be created | **PASS** ([CI run](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/runs/46200306317/job/141150772593)) |
| Voting in another flat's name | `cannot_vote_for_someone_elses_flat`, and in `flat_owner_cannot_take_over_another_flat_alone` → `NotFlatOwner` | **PASS** ([CI run](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/runs/46200306317/job/141150772593)) |
| Changing another flat's wallet | `flat_owner_cannot_take_over_another_flat_alone`: a flat owner proposes moving flat 3 to their own wallet; without a majority it can't execute and the owner is unchanged. `wallet_change_requires_vote`, `non_owner_cannot_propose_changes` | **PASS** ([CI run](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/runs/46200306317/job/141150772593)). Note: any flat owner may *open* such a proposal; only a majority can apply it |
| Adding a fake flat for an extra vote | `fake_flat_cannot_be_registered`, `only_manager_registers_flats` | **PASS** ([CI run](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/runs/46200306317/job/141150772593)) |
| Reusing the same invoice | `known_gap_same_receipt_hash_is_not_blocked_on_chain`: the program **accepts** a second proposal with the same receipt hash; it still needs 4 of 6 approvals to be paid | **NOT ENFORCED ON-CHAIN** (known gap). The web app blocks it (same file hash, same e-invoice ETTN, same printed number/date/total) and locks *Approve* for voters; those UI checks have no automated test yet |
| Another building's resident votes here | `resident_of_another_building_cannot_vote`: a flat of building B paired with building A's apartment, or B's apartment with A's proposal | **PASS**: `AccountMismatch`, no vote counted ([CI run](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/runs/46201588085/job/141154782675)) |
| A manager reaches another building's vault | `manager_cannot_reach_another_buildings_vault`: A's manager proposes a payment in B (`NotManager`); A's approved proposal is executed against B's vault (`AccountMismatch`); B's balance unchanged | **PASS** ([CI run](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/runs/46201588085/job/141154782675)) |
| Votes of one proposal counted for another | `concurrent_proposals_are_independent`: 5 proposals open at once with different vote counts; only the two with 4/6 are paid | **PASS** ([CI run](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/runs/46201588085/job/141154782675)) |
| Majority rule in bigger buildings | `building_with_20_flats`, `_50_flats`, `_100_flats`: exactly half can't pay, one more vote pays | **PASS** on-chain ([CI run](https://github.com/rojdaa623-lgtm/seffaf-apartman/actions/runs/46201588085/job/141154782675)). The web app itself is only exercised with 6 flats (see Future work) |
| Sponsor signs a transaction that isn't the app's | [`scripts/sponsor_attack_tests.py`](scripts/sponsor_attack_tests.py) sends 7 malicious transactions to the live `/api/sponsor`: malformed body, wrong fee payer, plain SOL transfer to an attacker, a transfer hidden next to a real app instruction, a non-allow-listed program (Memo), the sponsor used inside an instruction, an app instruction without the user's signature | **PASS**: all 7 refused before signing; sponsor balance unchanged (442,935,960 → 442,935,960 lamports, run on 29 Nov 2026). Runs in CI on every push to `main` |

Not covered by automated tests yet (so not claimed safe): the web app's duplicate-receipt and e-invoice checks (the tampered sample receipt was checked by hand on the live site), the role-based pages (they are UI; the program enforces the same rules on-chain), behaviour when the sponsor runs out of SOL, `/api/fund` abuse beyond its per-IP rate limit, `/api/receipts` storage, interrupted setups and RPC outages.

### Proof: vote signed by the flat's own wallet, fee paid by sponsor

A real vote on devnet, cast on the live site with Phantom by the owner of flat 6:

| | |
|---|---|
| Transaction | [`26tAUqN4…g2YuiwM`](https://explorer.solana.com/tx/26tAUqN4TgE5sXPnuZWtgx42MbpdKtgqRW79D3AuBHFaU91fYtgXHoLuD4op5KCnkf4MwN8XcfhZzRt7eg2YuiwM?cluster=devnet) (29 Nov 2026, slot 527400639, success) |
| Instruction | `cast_vote` (approve) on proposal #3; program log: `Daire 6 oy verdi: EVET (evet 2, hayir 0, esik 4)` ("flat 6 voted YES, 2 yes, 0 no, threshold 4") |
| **Signer (the flat's own wallet)** | `9pcHMVR83cErZxu8j8A9pSGrnMzj8qyDcreBU8kT9WNF`: the Phantom wallet registered as the owner of flat 6 ([flat account `Gy4U4EMq…1nbQ`](https://explorer.solana.com/address/Gy4U4EMq9GBcQ35t4TUX3WGjzRD5eVUuZX2XNdUT1nbQ?cluster=devnet)). The app holds no key for it; the program accepts the vote only because this wallet signed |
| **Fee payer (sponsor)** | `AzFSdgX79Z4dWipuE1mu67coCQqqVcTvUf5otzZDMy1n`: account #0 of the transaction, signed by `/api/sponsor` |
| Voter's balance | 98,843,040 → 98,843,040 lamports: **unchanged**. The sponsor paid the 85,000-lamport fee and refunded the vote record's rent in the same transaction |

**Privacy, stated precisely.** The app shows vote totals only and does not list what each neighbour paid. That is privacy in the interface: on-chain, `VoteRecord` and `Flat` accounts are public, as everything on Solana is.

---

## AI receipt reading (optional)

**Switched off on the public demo.** The live site has no AI API key configured, so it says *"AI receipt reading is switched off on this public demo"* and the manager fills in the fields by hand (the sample receipt pre-fills them from what is printed). Everything else (e-Arşiv QR checks, on-chain hash, voting) works without AI. With `ANTHROPIC_API_KEY` set, for example when running locally:

`POST /api/receipt` sends the photo to Claude vision with a **Zod-typed structured output** schema: vendor, date, total, VAT, line items, category, a one-line description for residents, whether an **e-Arşiv QR code** is present, and a list of **suspicion warnings**:

- line items don't add up to the total
- date older than 60 days or in the future
- handwritten, erased or corrected
- items unrelated to building expenses
- image is not a receipt

The model is instructed to never present a guess as fact. The AI **assists** residents; it does not decide — the vote does. If no API key is configured, the UI falls back to manual entry.

### e-Invoice QR verification (works without AI)

Every Turkish e-invoice (*e-Arşiv / e-Fatura*) carries a QR code whose JSON payload is defined by the Revenue Administration (GİB). The app decodes it in the browser (`app/src/lib/einvoice.ts`, jsQR) and runs offline checks, shown to the manager and again to every voter:

| Check | Catches |
|---|---|
| QR present and parseable | handwritten or made-up receipts |
| Seller VKN / TCKN passes the official checksum | invented tax numbers |
| **Buyer VKN = the building's VKN** (blocks) | invoices issued to someone else (e.g. the manager's own shopping) |
| **Seller VKN = registered VKN of the chosen payee** (blocks; not applied to reimbursements) | paying a different company than the one on the invoice |
| Invoice number format, year matches the date | edited invoice data |
| ETTN (invoice UUID) not used by an earlier proposal | **the same invoice re-photographed** (a new photo has a new hash, but the same ETTN) |
| Date not in the future, not older than 60 days | stale or post-dated receipts |
| Subtotal + VAT = total | tampered totals |
| Requested amount ≤ QR payable amount (**blocks** if more; less is shown as a partial payment) | asking for more than the invoice says |

A seller/payee mismatch, an amount above the invoice or a reused ETTN blocks the proposal in the UI and disables *Approve* for voters. A receipt without an e-invoice QR is labelled **Unverified receipt** in red, for the manager and for every voter. Supplier tax ids come from a supplier registry (in the demo, in the app; in production, an on-chain list the flats approve).

**Manager expense reimbursement.** The manager can't simply be paid: the only way money reaches the manager's wallet is a reimbursement, which needs an e-invoice with a QR code addressed to the building, can't exceed the invoice total, and is capped at 5,000 TL per calendar month (counting all non-cancelled reimbursements). Voters see "the money will go to the manager's wallet" and Approve is disabled if a rule is broken. The seller = payee rule doesn't apply, since the manager paid the seller out of pocket. The demo includes a genuine sample invoice and a tampered one to show both outcomes. These checks are offline consistency checks, **not** an official confirmation: querying GİB needs an authorised integration (roadmap).

**Privacy (KVKK):** no names go on-chain. Only the receipt's SHA-256 is on-chain; the receipt file and the AI reading live off-chain in Neon, keyed by that hash. The server stores a file only if its SHA-256 matches, and every voter's browser re-hashes it, so a receipt can't be silently replaced.

---

## Running locally

Requires Docker only.

```bash
docker compose up -d
docker exec seffaf-dev bash -l /workspace/scripts/dev.sh   # local validator with the program preloaded + Next.js
# open http://localhost:3000/demo → "Set up demo building"
```

Run the program tests:

```bash
docker exec -w /workspace/anchor seffaf-dev bash -lc "anchor build && cargo test"
```

Environment variables (see `.env.example`):

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SOLANA_RPC_URL` | `http://localhost:8899` or `https://api.devnet.solana.com` |
| `ANTHROPIC_API_KEY`, `AI_MODEL` | receipt reading (optional — manual entry otherwise) |
| `SPONSOR_SECRET_KEY` | devnet-only wallet that pays every network fee and the demo manager's rent |
| `DATABASE_URL` | Neon Postgres for receipt files and AI readings (optional; falls back to browser storage) |

## Demo flow (≈3 min)

1. One click creates a 6-flat building (each flat on its resident's own wallet or a demo key), registers the flats, **locks setup**, and every flat pays 1,000 tTRY → vault holds 6,000.
2. **Attack:** the manager tries to add a 7th flat and to withdraw from the vault directly — both rejected by the program.
3. Click **Use a sample receipt** (or upload a photo) → the app decodes the e-Arşiv QR code of the Turkish invoice (*"Asansör Bakım Ltd. Şti., ₺1,440 incl. VAT"*), runs the checks and pre-fills the form. (With AI reading switched on, AI also reads the receipt and flags anything odd; it is off on the public demo.)
4. 3/6 approvals: nothing moves. 4/6: the manager can pay, and the program sends the money to the vendor.
5. The vault balance drops and the paid proposal moves to **Closed proposals**; the (i) button shows outcome, vote totals, dates, payee and the verified receipt. Every movement of the vault is public on Solana Explorer through the vault address in the *Shared vault* panel.

**Roles come from the connected wallet.** Press **Connect** and pick a demo account (Manager, or a flat with a demo key) or your own wallet. The app reads the building on-chain: if the address is the `Apartment.manager` it opens **/demo/manager** (add invoices, pay approved proposals, withdraw, the cheating tests); if it owns a `Flat` it opens **/demo/resident** (pay monthly dues, approve or reject, see the flat's total). Each page shows only what that role may do, and the program enforces the same split on-chain. Any other address sees only the public totals. A step-by-step guide shows what to do next, and every resident's browser downloads each receipt file and re-hashes it against the on-chain fingerprint before they vote.

**No fees for users.** Every action is a gasless transaction: the browser sets the sponsor as fee payer, the user signs in their wallet, and `/api/sponsor` adds the sponsor's signature. The sponsor only co-signs transactions that call the program's resident/manager actions (plus token, associated-token and compute-budget instructions), never with its address inside an instruction. The program makes a voter pay the rent of their vote record, so a vote transaction starts with a refund of exactly that rent from the sponsor; the wallet's balance does not change. The same refund covers a flat owner's wallet-change proposal. Neither account type can be closed, so the refunded rent can't be recovered and farmed.

**One vault, one wallet per flat, all on-chain.** Every page shows the *Shared vault* panel: the vault's address (a token account owned by the program's PDA, linked to Solana Explorer), its balance, the program, how many flats are registered and the total dues paid in. Like the votes, the app does not list what each neighbour paid or which wallet they use: each resident sees their own flat's registered wallet and total on their page. This is privacy in the interface only. **On-chain, every `Flat` account (owner wallet, `total_paid`) is public**, like everything on Solana, and anyone reading the chain can see it; hiding per-flat amounts on-chain would need confidential transfers or zero-knowledge proofs (roadmap). A flat owner can bind their flat to another wallet (e.g. Phantom) with **Register my own wallet**: the program records it as a `ChangeWallet` proposal, and the new owner is written to the `Flat` account only after a majority of flats approves and it is executed, so a stolen key can't quietly take a flat over. The app deliberately does not list token transfers as if lira moved on Solana: tTRY is a worthless test token standing in for lira, and in production the money stays in the bank while Solana keeps the record (see *Money*). The app reads the building in two batched RPC requests per refresh, pauses while the tab is hidden, and only reports the network as busy after several refused requests in a row (the public devnet RPC rate-limits with HTTP 429).

---

## Trust model

What a resident has to trust, and what they can check for themselves.

**Guaranteed by the program (on-chain, anyone can verify):**
- The vault's authority is a PDA; no person holds a key that can move the money.
- A payment executes only with yes votes from more than half of *all* flats, only once, only to the recipient fixed in the proposal, and only if the vault still holds the amount.
- The flat count is fixed at creation and registration is closed after setup; each flat votes once per proposal.
- Every proposal stores the SHA-256 of its receipt file; it can't be changed afterwards.

**Verified in each voter's own browser (no need to trust the manager or our server):**
- The receipt file is downloaded and re-hashed; it must equal the on-chain hash. The server refuses to store a file whose hash doesn't match, and the UI blocks approval on a mismatch.
- The e-Arşiv QR checks run on that verified file, not on data the manager supplied.

**Still trusted today, and how it becomes trustless:**

| Assumption | Why it matters | Plan |
|---|---|---|
| **Program upgrade authority.** On devnet the deployer key (`C4b6…bbC9`) can upgrade the program | An upgrade could change the rules, including who can move the vault | Mainnet: hand the upgrade authority to a multisig with a timelock (e.g. Squads), then make the program immutable once audited |
| **AI reading** is produced and stored by our server under the file's hash | A compromised server could misreport what the AI saw | Residents can always open the verified receipt themselves; the AI only advises |
| **Duplicate receipts** are blocked in the UI (hash, ETTN, printed number/date/total) | A manager using another client could reuse a receipt; voters still see the warning | Enforce in the program with a receipt PDA seeded by the hash / ETTN (needs a redeploy) |
| **tTRY test token**: the demo manager is its mint authority | Only for the demo; minting doesn't touch the vault | No token in production: lira stays in a bank, payments via open banking (see *Money* below) |
| **Demo accounts** live in the browser; the sponsor wallet pays fees and the manager's rent | Demo convenience only | Embedded wallets (phone login) per resident |
| **Invoice authenticity** is checked offline (QR consistency) | A perfectly forged QR would pass | Fetch the invoice from e-invoice integrator APIs by ETTN (see below) |

### Each resident's own wallet

Trust only works if each flat's key belongs to its resident. At setup, every flat (1–6) can be given the address of a wallet **the resident created themselves** (e.g. Phantom on Devnet). `register_flat` writes that address into the flat's `Flat` account before `finalize_setup` locks the building; flats can never be added afterwards, which is exactly what the *fake flat* test checks. The app holds no key for such a flat: voting or paying dues asks that wallet to sign, and the program accepts a vote only if the signer is the flat's registered owner. Flats left empty get a **demo key** kept in the browser, so one person can try every role; each resident's *Your flat* card shows the flat's registered wallet labelled **Own wallet** or **Demo key**.

After setup a resident can move their flat to a wallet of their own with **Register my own wallet**. The program records it as a `ChangeWallet` proposal and writes the new owner only after a majority of flats approves and it is executed, so nobody can take a flat over with a stolen key. The resident's wallet never needs SOL: the sponsor pays the fees (see above), and at setup the manager pays the first dues of own-wallet flats on their behalf.

The **Connect** button works like Uniswap's: it auto-detects the Solana wallets installed in the browser (Wallet Standard, with a fallback for legacy injected providers; no extra packages) and opens the Manager or Resident page for the connected address.

### Vote privacy and when a vote is decided

- **Privacy.** The app never shows who voted how: residents see only totals ("3 Yes · 1 No · 1 not voted"), and a flat sees only that it has voted. **On-chain, votes are public:** each `VoteRecord` stores the flat number, the voter's wallet address, yes/no and the time, and the transaction log names the flat. Anyone reading the chain can link a vote to a flat's wallet. Fully secret ballots (e.g. encrypted or zero-knowledge voting) are on the roadmap.
- **Decision.** A payment can be executed as soon as yes votes reach the threshold (4 of 6 in the demo); later "no" votes can't undo that. With 3 "no" votes (of 6) the threshold can no longer be reached, so the proposal is effectively rejected. The app closes voting at that point and shows *Voting complete: Approved* or moves the proposal to *Completed* as *Rejected*. **The program itself still accepts votes until the deadline** (they can't change the outcome); closing votes on-chain at the decision point needs a program upgrade and is on the roadmap.

## Principle: verify at the source, never ask users for documents

Trust comes from reading data where it is created, not from files people upload.

| Data | Source of truth | Status |
|---|---|---|
| Dues and payments | Solana: vault balance, transfers and votes are read straight from the chain | **Live** |
| Invoices | e-invoice integrator (*özel entegratör*) APIs: fetch the official UBL-TR invoice by ETTN, put its hash on-chain | Next. Today the demo reads the e-Arşiv QR from a photo as a stand-in for this feed |
| Bank side | Open banking APIs: account balance and transfers confirmed by the bank | Next (hybrid model where lira stays in a bank) |

The on-chain `receipt_hash` field already fits this: today it holds the SHA-256 of the receipt image; with an integrator feed it holds the hash of the official e-invoice XML. No program change is needed.

## Money: a test token in the demo, a bank account in production

**In the demo**, amounts move as **tTRY**, a worthless test token on Solana devnet that stands in for Turkish lira. Each demo building creates its own tTRY token (2 decimals; the demo manager is its mint authority) and labels **1 tTRY = ₺1** for readability. It has no value, is not pegged to anything and cannot be exchanged for money.

**In the real product, no crypto is used for payments.** Paying with crypto assets is prohibited in Turkey (Central Bank of the Republic of Turkey, *Regulation on the Disuse of Crypto Assets in Payments*, 2021). So the money stays in the building's bank account in Turkish lira, and Solana is only the tamper-proof record of votes and approved payments. Once a payment is approved on-chain, it is made through open banking, and the bank's confirmation is checked against the approved proposal (recipient and amount). The program's rules (majority approval, fixed recipient, receipt hash) stay exactly the same; only the vault becomes a record of approvals instead of a token account.

## Working today (live on devnet)

- Solana program `GdXM…U9UV` deployed on devnet: building, flats, dues, proposals, votes, payouts from a PDA-owned vault, majority rule `⌊n/2⌋+1`.
- Live web app on Vercel: manager and resident pages, one-click demo building with 6 flats, Phantom (or any Wallet Standard wallet) for a flat's own wallet.
- Gasless transactions: the sponsor wallet pays every fee through the allow-listed `/api/sponsor`.
- e-Arşiv QR checks on invoices, receipt SHA-256 on-chain, re-hash in every voter's browser, "Unverified receipt" label.
- Dishonest-manager test buttons (direct withdrawal, fake 7th flat), both rejected by the program on devnet.
- 32 program tests and 7 live sponsor attacks, run in GitHub Actions.

### Mocked, hardcoded or switched off

Stated plainly so nothing is mistaken for a production feature:

- **tTRY is a worthless test token** on devnet, created per demo building (the demo manager is its mint authority). No real lira moves.
- **Demo keys:** flats without their own wallet, and the demo manager, use keypairs generated and kept in the browser.
- **AI receipt reading is switched off** on the public demo (no API key configured).
- **Sample receipts** are generated by the app (`sampleReceipt.ts`) with real e-Arşiv-format QR codes; the companies and tax ids on them are demo data.
- **Supplier registry** (names and tax ids) is a fixed list in the app.
- **Building rules** such as the building's tax id and the 5,000 TL monthly reimbursement cap are enforced in the app, not yet in the program.
- **Invoice checks are offline:** the QR data is checked for consistency, not confirmed with the Revenue Administration (GİB).

### Code written before the hackathon

None. The repository's first commit is on 27 Nov 2026, the first day of the hackathon. Before that only a written plan existed (not in this repository) and the toolchain was installed.

## Known limitations

- **Upgrade authority is the deployer's wallet (devnet).** The program was deployed from a single devnet key (`C4b6…bbC9`), which can still upgrade it. We kept it on purpose during the hackathon so bugs found in testing could be fixed quickly; it holds only worthless devnet SOL. Because an upgrade could change the rules, the real product hands the upgrade authority to a multisig with a timelock (e.g. [Squads](https://squads.so)) controlled by independent parties, and makes the program immutable once audited. Anyone can check the current authority on Solana Explorer.
- **A reused receipt is not blocked on-chain.** The program accepts a second payment proposal with the same receipt hash (proven by `known_gap_same_receipt_hash_is_not_blocked_on_chain`). The web app blocks it, voters see the warning, and no payment can leave the vault without 4 of 6 approvals. An on-chain guard (a receipt PDA seeded by the hash) would only catch a byte-identical file, since a new photo of the same invoice has a different hash; the real fix is checking the e-invoice ETTN fetched from an integrator. Adding the guard needs a program upgrade (≈2 devnet SOL for the upgrade buffer) and a coordinated client release, so it was left for after the hackathon.

## Future work

Not done for the hackathon, listed so nobody mistakes them for done:

- **On-chain duplicate-receipt guard**: a receipt PDA seeded by the file hash / e-invoice ETTN (needs a program upgrade).
- **Web app at scale**: the program's majority rule is tested with 20, 50 and 100 flats, but the web app reads all flats in one `getMultipleAccounts` call (100 accounts max), so it needs pagination beyond ~95 flats, and it has only been exercised with 6.
- **Interrupted operations**: a demo setup cut off half-way can leave a partly created building whose demo keys were not saved yet; setup should be resumable.
- **Production readiness**: a dedicated RPC provider instead of the rate-limited public devnet endpoint, structured error logging and alerts, separate Vercel environments with their own sponsor keys, backups of the Neon receipt store, and a review of what receipt data is stored.
- **Upgrade authority**: move it to a multisig with a timelock (e.g. Squads) or make the program immutable after an audit.
- **Sponsor funding**: `/api/fund` is limited per IP but can still be called repeatedly from many IPs; production needs authenticated buildings and a per-building fee budget.

## Roadmap

| Area | Hackathon | Next |
|---|---|---|
| Currency | Devnet test token **tTRY** (2 decimals, worthless) | Lira stays in the building's bank account; Solana is the tamper-proof record of votes and approved payments; payments are made through open banking |
| Wallets | Generated demo keypairs | Embedded wallets (Privy / Web3Auth), Solana Mobile |
| Fees | Gasless: sponsor wallet as fee payer, allow-listed co-signing | Per-building fee budget, paid from the dues |
| Receipt authenticity | Hash + offline e-Arşiv QR checks (+ AI warnings when switched on) | Invoice fetched from e-invoice integrator APIs by ETTN; no uploads |
| Bank side | Not connected (devnet token) | Open banking APIs confirm balances and transfers at the source |
| Suppliers | Fixed demo registry with tax ids | **Propose a new supplier** by vote: name, VKN and wallet go into an on-chain registry once a majority approves |
| Rules (building VKN, reimbursement cap) | Enforced in the app | Stored in the Apartment account and enforced by the program |
| Voting | Open on-chain, totals-only in the app; app closes voting once decided | Secret ballots; the program closes voting at the decision point |
| Voting weight | 1 flat = 1 vote | Land share (*arsa payı*) as in the Condominium Law |
| Small expenses | Every payment voted | Monthly fast-spend limit for emergencies |

**Business model:** small per-flat monthly subscription collected with dues; licensing to professional management companies, for whom verifiable transparency is a selling point.

**Legal framing:** this does not replace the general assembly under the Turkish Condominium Law (*Kat Mülkiyeti Kanunu*); it makes its decisions transparent and enforceable.

---

## Tech stack

Solana · Rust · Anchor 1.2.2 · SPL Token · LiteSVM · Next.js 16 · TypeScript · Tailwind · Claude vision (optional) · Neon Postgres · Vercel · Docker

## Team

Rojda — solo: Solana program, tests, web app, sponsor service, demo video and pitch deck.

