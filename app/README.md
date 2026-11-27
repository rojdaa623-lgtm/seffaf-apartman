# Şeffaf Apartman — web app

Next.js 16 front end and API routes. See the [root README](../README.md) for the full project overview.

| Path | What it does |
|---|---|
| `src/components/Dashboard.tsx` | Main UI: role switcher (manager / flat 1–5 / observer), vault, proposals, voting, history with Explorer links |
| `src/lib/solana.ts` | RPC connection, PDA helpers, typed Anchor client |
| `src/lib/demo.ts` | One-click demo: creates wallets, tTRY mint, apartment, 5 flats, locks setup, pays dues |
| `src/lib/receipt.ts` | Receipt image hashing (SHA-256) and thumbnails |
| `src/app/api/receipt` | AI receipt reading with Claude vision + Zod structured output |
| `src/app/api/receipts` | Off-chain receipt store in Neon Postgres, keyed by on-chain hash |
| `src/app/api/fund` | Devnet-only sponsor wallet that funds demo accounts (rate-limited) |

## Run

```bash
npm install
npm run dev        # expects NEXT_PUBLIC_SOLANA_RPC_URL (see ../.env.example)
npm run build
```

Deployed on Vercel with Root Directory `app`: https://seffaf-apartman.vercel.app
