# Şeffaf Apartman — Transparent Apartment Dues on Solana

> **"Where did our dues go?"** — the most common argument in every Turkish apartment building.
> Şeffaf Apartman answers it with code: dues go into an on-chain vault that **no single person can open**. Money leaves only when a **majority of flats** approves a receipt-backed proposal. AI reads the receipts.

**Dev3pack Global Hackathon · Superteam Türkiye · 27–29 Nov 2026**

| | |
|---|---|
| Live demo | https://seffaf-apartman.vercel.app |
| Program (devnet) | [`GdXMRqP1fFbgaLWX7a9pmXtZJvumWGK6vngRn2B5U9UV`](https://explorer.solana.com/address/GdXMRqP1fFbgaLWX7a9pmXtZJvumWGK6vngRn2B5U9UV?cluster=devnet) |
| Pitch deck | `TODO: link` |
| Demo video | `TODO: link` |

---

## The problem

Turkey has millions of apartment buildings run by a volunteer or paid manager (*yönetici*) who collects monthly dues (*aidat*) into their own bank account. Residents see a spreadsheet at best. Disputes about spending are routine, and existing management apps (e.g. Apsiyon) only **record** what the manager did — the manager still controls both the money and the records.

## The solution

| Today | Şeffaf Apartman |
|---|---|
| Dues go to the manager's account | Dues go to a vault owned by a **program-derived address (PDA)** — nobody holds its key |
| Manager spends, then reports | Manager **proposes** a payment with a receipt; flats vote |
| Records can be edited | Every payment, vote and receipt hash is on-chain and verifiable on Solana Explorer |
| Receipts are paper in a drawer | AI extracts vendor, date, amount, VAT, category and **flags suspicious receipts** |

> Other apps record what the manager does. Here, the manager **cannot** do anything without majority approval. The rules are enforced by code, not trust.

---

## How it works

```
 Resident wallets ──pay_dues──▶ ┌──────────────────────────┐
                                │  Vault (SPL token acct)  │
                                │  owner = Apartment PDA   │
                                └────────────┬─────────────┘
                                             │ transfer_checked, signed by PDA seeds
 Manager ──create_proposal(receipt_hash)──▶ Proposal ──▶ only if yes_votes ≥ ⌊n/2⌋+1
                                             ▲
 Flat owners ──cast_vote (1 flat = 1 vote)───┘

 Receipt photo ──▶ /api/receipt (Claude vision) ──▶ structured JSON + warnings
              └──▶ SHA-256 hash ──▶ stored on-chain in the Proposal
                              └──▶ thumbnail + AI summary in Neon, keyed by hash
```

### Repository layout

```
anchor/programs/seffaf_apartman/   Solana program (Rust, Anchor 1.2.2)
  src/instructions/                one file per instruction
  src/state.rs                     account definitions
  tests/                           23 LiteSVM tests
app/                               Next.js 16 web app
  src/app/page.tsx                 landing page (problem, how it works, security, FAQ)
  src/components/Dashboard.tsx     live demo (/demo): role switcher, guided steps, proposals, votes, log
  src/lib/sampleReceipt.ts         generates a sample e-Arşiv receipt so anyone can try the flow
  src/lib/solana.ts, demo.ts       client, PDAs, one-click demo setup
  src/app/api/receipt/             AI receipt reading (Claude vision, structured output)
  src/app/api/receipts/            off-chain receipt store (Neon Postgres)
  src/app/api/fund/                devnet sponsor wallet for demo accounts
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
| Receipt swapped after approval | SHA-256 of the image is stored on-chain at proposal time; anyone can hash the original and compare | — |
| Same receipt submitted twice | The app blocks a receipt whose hash was already used, and flags a duplicate proposal with approval disabled. **Known gap:** the program itself does not yet enforce hash uniqueness, and a re-photographed receipt has a new hash. Planned: a receipt PDA seeded by the hash, and e-Arşiv QR / invoice-number (ETTN) checks | — |
| Overspending / two proposals draining the vault | Balance check at create **and** execute | `payment_fails_if_vault_is_short_at_execution` |
| Old wallet keeps voting after a lost phone | `ChangeWallet` via vote; old key rejected afterwards | `wallet_change_requires_vote` |

### Tests

23 tests run against the compiled program in [LiteSVM](https://github.com/LiteSVM/litesvm) (`anchor/programs/seffaf_apartman/tests/`), including time travel for deadline tests:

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
```

---

## AI receipt reading

`POST /api/receipt` sends the photo to Claude vision with a **Zod-typed structured output** schema: vendor, date, total, VAT, line items, category, a one-line description for residents, whether an **e-Arşiv QR code** is present, and a list of **suspicion warnings**:

- line items don't add up to the total
- date older than 60 days or in the future
- handwritten, erased or corrected
- items unrelated to building expenses
- image is not a receipt

The model is instructed to never present a guess as fact. The AI **assists** residents; it does not decide — the vote does. If no API key is configured, the UI falls back to manual entry.

**Privacy (KVKK):** no names go on-chain. Only the receipt's SHA-256 is on-chain; the thumbnail and AI summary live off-chain in Neon, keyed by that hash (first write wins, so a receipt can't be silently replaced).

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
| `SPONSOR_SECRET_KEY` | devnet-only wallet that funds demo accounts with SOL |
| `DATABASE_URL` | Neon Postgres for receipt thumbnails (optional) |

## Demo flow (≈3 min)

1. One click creates a 5-flat building, registers flats, **locks setup**, and every flat pays 1,000 tTRY → vault holds 5,000.
2. **Attack:** the manager tries to add a 6th flat and to withdraw from the vault directly — both rejected by the program.
3. Click **Use a sample receipt** (or upload a photo) → AI reads the Turkish receipt (*"Asansör Bakım Ltd. Şti., ₺1,440 incl. VAT"*), fills the form in English and flags anything odd.
4. 2/5 approvals: nothing moves. 3/5: payment goes to the vendor automatically.
5. Open the transaction on Solana Explorer: *"Where did our dues go? Right here."*

Switch roles (Manager, Flat 1–5, Auditor) from the top bar to see each perspective. A step-by-step guide at the top of the demo always shows what to do next, and any resident can re-hash a receipt file to check it against the on-chain hash.

---

## Design decisions & roadmap

| Area | Hackathon | Next |
|---|---|---|
| Currency | Devnet test token **tTRY** (2 decimals) | Hybrid: money stays in a bank, chain is the approval & audit layer; or stablecoin |
| Wallets | Generated demo keypairs | Embedded wallets (Privy / Web3Auth), Solana Mobile |
| Fees | Sponsor wallet | Fee payer / gasless |
| Receipt authenticity | Hash + AI warnings | **e-Arşiv QR verification** (VKN, amount, date cross-checked with AI) |
| Voting weight | 1 flat = 1 vote | Land share (*arsa payı*) as in the Condominium Law |
| Small expenses | Every payment voted | Monthly fast-spend limit for emergencies |

**Business model:** small per-flat monthly subscription collected with dues; licensing to professional management companies, for whom verifiable transparency is a selling point.

**Legal framing:** this does not replace the general assembly under the Turkish Condominium Law (*Kat Mülkiyeti Kanunu*); it makes its decisions transparent and enforceable.

---

## Tech stack

Solana · Rust · Anchor 1.2.2 · SPL Token · LiteSVM · Next.js 16 · TypeScript · Tailwind · Claude vision (structured outputs) · Neon Postgres · Vercel · Docker

