import Link from "next/link";
import Logo from "@/components/Logo";

const PROGRAM_ID = "GdXMRqP1fFbgaLWX7a9pmXtZJvumWGK6vngRn2B5U9UV";
const PROGRAM_URL = `https://explorer.solana.com/address/${PROGRAM_ID}?cluster=devnet`;
const GITHUB_URL = "https://github.com/rojdaa623-lgtm/seffaf-apartman";

export default function Landing() {
  return (
    <div className="min-h-screen bg-white text-slate-900">
      <Nav />
      <Hero />
      <Problem />
      <HowItWorks />
      <WhySolana />
      <Guarantees />
      <AiSection />
      <Comparison />
      <TryIt />
      <Faq />
      <Footer />
    </div>
  );
}

function Nav() {
  return (
    <header className="sticky top-0 z-10 border-b border-slate-100 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="flex items-center gap-2.5">
          <Logo size={34} />
          <span className="font-bold">Şeffaf Apartman</span>
        </Link>
        <nav className="flex items-center gap-1 text-sm sm:gap-4">
          <a href="#how" className="hidden text-slate-600 hover:text-slate-900 sm:inline">
            How it works
          </a>
          <a href="#solana" className="hidden text-slate-600 hover:text-slate-900 sm:inline">
            Why Solana
          </a>
          <a href="#security" className="hidden text-slate-600 hover:text-slate-900 sm:inline">
            Security
          </a>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="px-2 text-slate-600 hover:text-slate-900">
            GitHub
          </a>
          <Link
            href="/demo"
            className="inline-flex h-10 items-center rounded-xl bg-emerald-700 px-4 font-semibold text-white shadow-sm transition hover:bg-emerald-800"
          >
            Live demo
          </Link>
        </nav>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="bg-gradient-to-b from-emerald-50 to-white">
      <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 md:grid-cols-[1.1fr_1fr] md:py-24">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">
            Apartment dues · Solana · e-invoice checks
          </p>
          <h1 className="mt-3 text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
            &ldquo;Where did our dues go?&rdquo;
            <br />
            <span className="text-emerald-700">Now everyone can see.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg text-slate-600">
            Şeffaf Apartman (&ldquo;Transparent Apartment&rdquo;) keeps a building&apos;s dues in a shared vault
            that <b className="text-slate-900">no single person can open</b>, not even the manager. Money moves
            only when a <b className="text-slate-900">majority of flats approves</b> a receipt-backed proposal.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/demo"
              className="inline-flex h-14 items-center justify-center rounded-xl bg-emerald-700 px-8 text-lg font-semibold text-white shadow-lg shadow-emerald-900/20 transition hover:-translate-y-0.5 hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              Try the live demo →
            </Link>
            <a
              href="#how"
              className="inline-flex h-14 items-center justify-center rounded-xl border border-slate-300 bg-white px-8 text-lg font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              How it works
            </a>
          </div>
          <p className="mt-4 text-sm text-slate-500">
            No wallet or sign-up needed. Runs on Solana devnet with test tokens.
          </p>
        </div>
        <HeroCard />
      </div>
    </section>
  );
}

/** A static picture of what a resident sees: one proposal, its receipt and the vote. */
function HeroCard() {
  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xl shadow-emerald-900/5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">Shared vault · Cinar Apartments</p>
        <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-800 ring-1 ring-inset ring-violet-200">
          Solana Devnet
        </span>
      </div>
      <p className="mt-1 text-3xl font-bold tabular-nums">6,000.00 tTRY</p>
      <div className="mt-5 rounded-2xl border border-slate-200 p-4">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-500">#0</span>
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Voting</span>
        </div>
        <p className="mt-1 font-semibold">1,440.00 tTRY → Elevator Maintenance Ltd.</p>
        <p className="text-sm text-slate-600">Monthly elevator maintenance and cable lubrication</p>
        <div className="mt-3 rounded-xl bg-violet-50 p-3 text-xs text-violet-900">
          <b>e-Invoice QR checked:</b> total ₺1,440 incl. ₺240 VAT · totals add up · seller tax id valid
        </div>
        <div className="relative mt-4 h-3 overflow-hidden rounded-full bg-slate-100">
          <div className="absolute inset-y-0 left-0 w-[50%] bg-emerald-600" />
          <div className="absolute inset-y-0 left-[66.7%] w-0.5 bg-slate-900" />
        </div>
        <p className="mt-1 text-xs text-slate-500">3 yes · 0 no · 4 of 6 needed</p>
        <div className="mt-3 flex gap-2">
          <span className="rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-semibold text-white">Approve</span>
          <span className="rounded-lg bg-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-800">Reject</span>
        </div>
      </div>
      <p className="mt-3 font-mono text-[10px] text-slate-500">receipt sha256: 9f2c…e41a · on-chain</p>
    </div>
  );
}

function Section({
  id,
  eyebrow,
  title,
  children,
  tint = false,
}: {
  id?: string;
  eyebrow: string;
  title: string;
  children: React.ReactNode;
  tint?: boolean;
}) {
  return (
    <section id={id} className={`scroll-mt-16 ${tint ? "bg-slate-50" : ""}`}>
      <div className="mx-auto max-w-6xl px-4 py-16 md:py-20">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-emerald-700">{eyebrow}</p>
        <h2 className="mt-2 max-w-3xl text-2xl font-bold leading-tight tracking-tight sm:text-3xl">{title}</h2>
        <div className="mt-8">{children}</div>
      </div>
    </section>
  );
}

function Problem() {
  const points = [
    [
      "Dues go into one person's account",
      "In most Turkish buildings the manager (yönetici) collects monthly dues (aidat) into a personal bank account.",
    ],
    [
      "Residents see a spreadsheet, at best",
      "Spending is reported after the fact, if at all. Receipts sit in a drawer; records can be edited.",
    ],
    [
      "Today's apps only record",
      "Existing management apps log what the manager did. The manager still controls both the money and the records.",
    ],
  ];
  return (
    <Section eyebrow="The problem" title="The most common argument in every apartment building">
      <div className="grid gap-4 md:grid-cols-3">
        {points.map(([t, d]) => (
          <div key={t} className="rounded-2xl border border-slate-200 p-6">
            <h3 className="font-semibold">{t}</h3>
            <p className="mt-2 text-sm text-slate-600">{d}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

function HowItWorks() {
  const steps = [
    [
      "Residents pay into a vault nobody owns",
      "Every flat pays its dues into one shared vault on Solana. The vault belongs to the program (a PDA), not to the manager or any person, and each flat is bound to its resident's own wallet.",
    ],
    [
      "The manager proposes, with the receipt",
      "To pay a supplier, the manager opens a proposal with the invoice. Its SHA-256 fingerprint goes on-chain and the e-Arşiv QR code is checked: tax id, totals, date and whether the invoice was already used.",
    ],
    [
      "The flats vote, the program pays",
      "One flat, one vote, signed in each resident's wallet. Only when more than half approve does the program pay the supplier directly. Nobody can skip a step.",
    ],
  ];
  return (
    <Section id="how" eyebrow="How it works" title="Three steps, all enforced by code" tint>
      <ol className="grid gap-4 md:grid-cols-3">
        {steps.map(([t, d], i) => (
          <li key={t} className="relative rounded-2xl border border-slate-200 bg-white p-6">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-700 text-sm font-bold text-white">
              {i + 1}
            </span>
            <h3 className="mt-4 text-lg font-semibold">{t}</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{d}</p>
          </li>
        ))}
      </ol>
      <div className="mt-8">
        <Link
          href="/demo"
          className="inline-flex h-12 items-center gap-2 rounded-xl bg-emerald-700 px-6 font-semibold text-white shadow-sm transition hover:bg-emerald-800"
        >
          Try Demo →
        </Link>
      </div>
    </Section>
  );
}

function WhySolana() {
  const items = [
    [
      "A vault no person controls",
      "A program-derived address (PDA) can hold tokens and sign payouts only through the program's rules. That is the core guarantee: no key exists that the manager could hold.",
    ],
    [
      "Every vote is a signature",
      "A vote is a transaction signed by the flat's own wallet and stored as its own account, so it can't be forged, repeated or changed later.",
    ],
    [
      "Cheap enough for every vote",
      "A transaction costs a fraction of a cent and confirms in seconds, so each dues payment and each vote can be its own on-chain record. In this demo a sponsor pays even that.",
    ],
    [
      "Anyone can check it",
      "Accounts and transactions are public. A resident, an auditor or a court can verify the vault, the flats and the votes on Solana Explorer without asking the manager.",
    ],
  ];
  return (
    <Section id="solana" eyebrow="Why Solana" title="Trust comes from the program, not from the manager">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map(([t, d]) => (
          <div key={t} className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="font-semibold">{t}</h3>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">{d}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Guarantees() {
  const items = [
    ["No one holds the vault key", "The vault is a token account owned by a program-derived address (PDA). The program, not a person, signs every payout."],
    ["Majority rule", "A payment executes only with more than half of all flats approving, checked again by the program at execution time."],
    ["Receipts can't be swapped", "The receipt's hash is locked into the proposal. Anyone can re-hash the file and compare."],
    ["Fake invoices get flagged", "The official e-Arşiv QR code is decoded and checked: tax id, totals, date, amount and whether the invoice was already used."],
    ["No fake flats", "The number of flats is fixed at creation and setup is locked, so the manager can't add votes later."],
    ["No double voting", "Each vote is its own on-chain record per flat and proposal; a second vote fails."],
    ["Changing rules needs a vote too", "Changing a flat's wallet or the manager is also a proposal the flats vote on."],
    ["Every step is public", "Each payment, vote and receipt hash is a Solana transaction anyone can check on Explorer."],
  ];
  return (
    <Section id="security" eyebrow="Why you can trust it" title="Even a dishonest manager can't take the money">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map(([t, d]) => (
          <div key={t} className="rounded-2xl border border-slate-200 p-5">
            <p className="font-semibold">
              <span className="mr-2 text-emerald-700">✓</span>
              {t}
            </p>
            <p className="mt-1 text-sm text-slate-600">{d}</p>
          </div>
        ))}
      </div>
      <p className="mt-6 text-sm text-slate-600">
        The demo includes a <b>dishonest manager test</b>: it signs a direct withdrawal and a fake-flat registration
        with the manager&apos;s real key, and you can watch the program reject both.
      </p>
    </Section>
  );
}

function AiSection() {
  return (
    <Section eyebrow="AI receipt reading (optional)" title="Residents don't need to be accountants" tint>
      <div className="grid items-start gap-8 md:grid-cols-2">
        <div className="space-y-3 text-slate-600">
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
            <b>Switched off on the public demo.</b> There the manager fills in the fields by hand. The e-Arşiv QR checks
            and the on-chain receipt hash work without AI.
          </p>
          <p>
            When the manager attaches a receipt, Claude extracts the vendor, date, total, VAT, line items and
            category, and writes a one-line description residents can understand.
          </p>
          <p>It also raises warnings residents should look at before voting, for example when:</p>
          <ul className="list-inside list-disc space-y-1">
            <li>line items don&apos;t add up to the total</li>
            <li>the receipt is old or dated in the future</li>
            <li>it is handwritten or shows corrections</li>
            <li>it lists items unrelated to the building</li>
            <li>the image isn&apos;t a receipt at all</li>
          </ul>
          <p className="text-sm">
            The AI never moves money: it only informs the vote. The decision stays with the residents.
          </p>
        </div>
        <div className="rounded-2xl border border-violet-200 bg-white p-5 text-sm">
          <p className="font-semibold text-violet-900">Example of an AI reading</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-violet-900">
            <dt className="text-violet-600">Vendor</dt>
            <dd>Asansör Bakım Ltd. Şti.</dd>
            <dt className="text-violet-600">Date</dt>
            <dd>2026-11-28</dd>
            <dt className="text-violet-600">Total / VAT</dt>
            <dd>₺1,440 / ₺240</dd>
            <dt className="text-violet-600">Category</dt>
            <dd>Elevator</dd>
            <dt className="text-violet-600">e-Invoice QR</dt>
            <dd>Present</dd>
          </dl>
          <p className="mt-3 rounded bg-amber-100 px-2 py-1 text-amber-900">
            ⚠ Example warning: &ldquo;Line items total ₺1,150 but the receipt total is ₺1,440.&rdquo;
          </p>
        </div>
      </div>
    </Section>
  );
}

function Comparison() {
  const rows = [
    ["Where dues go", "Manager's personal account", "Program-owned vault, no private key"],
    ["Who decides spending", "The manager", "Majority of flats, by vote"],
    ["Records", "Editable spreadsheet", "Public, permanent Solana transactions"],
    ["Receipts", "Paper in a drawer", "Hash on-chain + e-invoice QR checks for every vote"],
    ["Checking it", "Trust the manager", "Anyone can verify on Solana Explorer"],
  ];
  return (
    <Section eyebrow="Today vs. Şeffaf Apartman" title="Other apps record what the manager did. Here the manager can't act alone.">
      <div className="overflow-x-auto rounded-2xl border border-slate-200">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="p-4 font-medium" />
              <th className="p-4 font-medium">Today</th>
              <th className="p-4 font-medium text-emerald-800">Şeffaf Apartman</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([k, a, b]) => (
              <tr key={k} className="border-t border-slate-100">
                <td className="p-4 font-medium">{k}</td>
                <td className="p-4 text-slate-600">{a}</td>
                <td className="p-4 font-medium text-emerald-900">{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function TryIt() {
  const steps = [
    ["Set up", "One click builds a 6-flat building. Give a flat your own wallet, or let the demo create a key (≈ 1 minute)."],
    ["Add an invoice", "Connect as the Manager and add the sample receipt as a payment proposal."],
    ["Vote", "Connect as four flats and approve. Watch the bar cross the line."],
    ["Pay & check", "As the Manager, pay the supplier. The vault balance drops and the closed proposal shows who was paid."],
    ["Try to cheat", "As the Manager, try to empty the vault or add a fake flat. Both are rejected."],
  ];
  return (
    <section className="bg-emerald-900 text-white">
      <div className="mx-auto max-w-6xl px-4 py-16 md:py-20">
        <p className="text-sm font-semibold uppercase tracking-wide text-emerald-300">Try it in 2 minutes</p>
        <h2 className="mt-2 text-3xl font-bold tracking-tight">Connect as the manager or a resident</h2>
        <p className="mt-2 max-w-2xl text-emerald-100">
          Residents can register their own wallet for their flat; any flat without one gets a demo key, so you can
          play every role yourself. The app detects your role and opens the Manager or Resident page. It pays every network fee, and a
          step-by-step guide tells you what to do next.
        </p>
        <ol className="mt-8 grid gap-3 md:grid-cols-5">
          {steps.map(([t, d], i) => (
            <li key={t} className="rounded-2xl bg-white/10 p-4">
              <p className="text-sm font-semibold text-emerald-300">Step {i + 1}</p>
              <p className="mt-1 font-semibold">{t}</p>
              <p className="mt-1 text-sm text-emerald-100">{d}</p>
            </li>
          ))}
        </ol>
        <Link
          href="/demo"
          className="mt-8 inline-flex h-12 items-center rounded-xl bg-white px-6 font-semibold text-emerald-900 shadow-sm transition hover:bg-emerald-50"
        >
          Open the live demo →
        </Link>
      </div>
    </section>
  );
}

function Faq() {
  const qs = [
    [
      "Is this real money?",
      "No. The demo runs on Solana devnet with tTRY, a worthless test token that stands in for Turkish lira. Paying with crypto is not allowed in Turkey, so in the real product the money stays in the building's bank account and payments are made through open banking; Solana only keeps the tamper-proof record of votes and approved payments.",
    ],
    [
      "Do residents need to understand crypto?",
      "No. The goal is an experience like a banking app: residents see proposals, receipts and a vote button. Each resident creates their own wallet (in production an embedded wallet with a phone login), so only they can vote for their flat. In the demo, flats without a wallet get a demo key kept in the browser, so one person can try every role.",
    ],
    [
      "What if a flat owner loses their wallet?",
      "Changing a flat's wallet is itself a proposal. The other flats vote to move the flat to a new wallet, so nobody is locked out and the manager can't take over a flat alone.",
    ],
    [
      "What if the manager is replaced?",
      "Changing the manager is also a vote. The new manager gets exactly the same limited powers: they can propose, never spend alone.",
    ],
    [
      "What do I still have to trust?",
      "The program guarantees the money rules, and your browser re-checks every receipt file against the chain. What's left is listed openly in our README: on devnet the program can still be upgraded by its deployer (on mainnet this goes to a multisig with a timelock, then immutable), and, where AI reading is switched on, the AI summary comes from our server.",
    ],
    [
      "Do managers have to upload documents?",
      "The goal is no. Payments are already verified at the source, on Solana. Invoices will be fetched directly from e-invoice integrator APIs and bank data through open banking. In this demo, a receipt photo with its e-Arşiv QR code stands in for that feed.",
    ],
    [
      "Where are receipt images stored?",
      "Only the receipt's SHA-256 hash is on-chain. The image (and the AI summary, where AI reading is on) is stored off-chain, keyed by that hash, so anyone can check the file wasn't changed.",
    ],
  ];
  return (
    <Section eyebrow="FAQ" title="Questions people ask">
      <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200">
        {qs.map(([q, a]) => (
          <details key={q} className="group p-5">
            <summary className="flex cursor-pointer list-none items-center justify-between font-semibold">
              {q}
              <span className="ml-4 text-slate-500 transition group-open:rotate-45">+</span>
            </summary>
            <p className="mt-2 text-sm text-slate-600">{a}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-slate-200">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-slate-500">
        <div className="flex items-center gap-2">
          <Logo size={24} />
          <span>Şeffaf Apartman · Built for the Dev3pack Global Hackathon (Superteam Türkiye), Nov 2026</span>
        </div>
        <div className="flex flex-wrap gap-4">
          <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="hover:text-slate-900">
            Source code
          </a>
          <a href={PROGRAM_URL} target="_blank" rel="noreferrer" className="hover:text-slate-900">
            Program on Solana Explorer
          </a>
          <Link href="/demo" className="hover:text-slate-900">
            Live demo
          </Link>
        </div>
      </div>
    </footer>
  );
}
