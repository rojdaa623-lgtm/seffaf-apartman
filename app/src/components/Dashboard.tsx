"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createTransferInstruction } from "@solana/spl-token";

import {
  BN,
  IS_LOCAL,
  Keypair,
  PublicKey,
  RPC_URL,
  TOKEN_PROGRAM_ID,
  Transaction,
  connection,
  explainError,
  explorerAddress,
  explorerTx,
  formatTry,
  getOrCreateAssociatedTokenAccount,
  KURUS,
  pda,
  programFor,
  sendAndConfirmTransaction,
  short,
  tokenBalance,
} from "@/lib/solana";
import {
  APARTMENT_TAX_ID,
  Demo,
  FLAT_COUNT,
  MONTHLY_REIMBURSEMENT_LIMIT,
  SUPPLIER_CATEGORIES,
  SUPPLIER_TAX_IDS,
  VOTING_PERIOD,
  clearDemo,
  loadDemo,
  setupDemo,
} from "@/lib/demo";
import Logo from "./Logo";
import { makeSampleReceipt } from "@/lib/sampleReceipt";
import {
  Check,
  EInvoice,
  blockingFailures,
  checkEInvoice,
  decodeQrFromImage,
  parseEInvoiceQr,
  summarize,
} from "@/lib/einvoice";
import {
  CATEGORY_LABELS,
  ReceiptInfo,
  StoredReceipt,
  blobToDataUrl,
  clearReceipts,
  fetchOriginal,
  fetchReceipts,
  loadReceipts,
  normalizeReceiptImage,
  normalizeInfo,
  receiptContentKey,
  saveReceipt,
  sha256,
  toHex,
} from "@/lib/receipt";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Role = "manager" | "observer" | number; // number = flat no

type LogEntry = { time: string; msg: string; sig?: string; kind: "ok" | "err" | "info" };

type FlatView = { no: number; owner: PublicKey; totalPaid: number };

type ProposalKindView =
  | { type: "payment"; recipient: PublicKey; amount: number }
  | { type: "changeWallet"; flatNo: number; newOwner: PublicKey }
  | { type: "changeManager"; newManager: PublicKey };

type ProposalView = {
  address: PublicKey;
  id: number;
  proposer: PublicKey;
  kind: ProposalKindView;
  receiptHash: string;
  description: string;
  yes: number;
  no: number;
  deadline: number;
  status: "active" | "executed" | "cancelled";
  myVote: boolean | null; // null = has not voted
};

/** A receipt file checked in this browser against the hash stored on-chain. */
type VerifiedReceipt = {
  status: "verified" | "mismatch" | "missing";
  /** The verified file (data URL), for display and download. */
  url?: string;
  /** e-invoice QR data decoded from the verified file, if it has one. */
  einv: EInvoice | null;
  checkedAt: number;
};

/** Downloads a proposal's receipt file, re-hashes it and decodes its QR code, all locally. */
async function verifyReceipt(hashHex: string): Promise<VerifiedReceipt> {
  const checkedAt = Date.now();
  const original = await fetchOriginal(hashHex);
  if (!original) return { status: "missing", einv: null, checkedAt };
  const blob = await (await fetch(original)).blob();
  if (toHex(await sha256(blob)) !== hashHex) return { status: "mismatch", einv: null, checkedAt };
  const text = await decodeQrFromImage(blob).catch(() => null);
  return { status: "verified", url: original, einv: text ? parseEInvoiceQr(text) : null, checkedAt };
}

const REIMBURSEMENT_LABEL = "Manager expense reimbursement";

/** Calendar month (local time) a proposal was opened in; derived from its deadline. */
function monthOf(deadline: number): string {
  const d = new Date((deadline - VOTING_PERIOD) * 1000);
  return `${d.getFullYear()}-${d.getMonth() + 1}`;
}

/** Sum of non-cancelled reimbursements to `manager` opened in `month` (optionally only before `beforeId`). */
function reimbursedInMonth(proposals: ProposalView[], manager: PublicKey, month: string, beforeId?: number): number {
  return proposals.reduce(
    (sum, q) =>
      q.kind.type === "payment" &&
      q.status !== "cancelled" &&
      q.kind.recipient.equals(manager) &&
      monthOf(q.deadline) === month &&
      (beforeId === undefined || q.id < beforeId)
        ? sum + q.kind.amount
        : sum,
    0,
  );
}

type ChainState = {
  name: string;
  manager: PublicKey;
  totalFlats: number;
  threshold: number;
  vault: number;
  flats: FlatView[];
  proposals: ProposalView[];
  /** When the chain was read (seconds). Deadline checks use this. */
  fetchedAt: number;
};

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function Dashboard() {
  // The component only runs in the browser (ssr: false), so localStorage can be read up front.
  const [demo, setDemo] = useState<Demo | null>(() => loadDemo());
  const [role, setRole] = useState<Role>("manager");
  const [state, setState] = useState<ChainState | null>(null);
  const [netError, setNetError] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<Record<string, StoredReceipt>>(() => loadReceipts());
  // Receipt hashes already looked up on the server (Neon): not asked again on every refresh.
  const askedReceipts = useRef<Set<string>>(new Set());
  // Receipt files verified in this browser (hash -> result). Voters trust only these.
  const [verified, setVerified] = useState<Record<string, VerifiedReceipt>>({});
  const verifiedRef = useRef<Record<string, VerifiedReceipt>>({});
  const verifying = useRef<Set<string>>(new Set());

  const log = useCallback((msg: string, kind: LogEntry["kind"] = "info", sig?: string) => {
    const time = new Date().toLocaleTimeString("en-GB");
    setLogs((l) => [{ time, msg, sig, kind }, ...l].slice(0, 80));
  }, []);

  const roleKeypair: Keypair | null = useMemo(() => {
    if (!demo) return null;
    if (role === "manager") return demo.manager;
    if (role === "observer") return null;
    return demo.residents[role - 1];
  }, [demo, role]);

  // Read the current state from the chain
  const refresh = useCallback(async () => {
    if (!demo) return;
    try {
      const p = programFor(demo.manager);
      const apt = await p.account.apartment.fetch(demo.apartment);
      const flatPdas = Array.from({ length: apt.totalFlats }, (_, i) => pda.flat(demo.apartment, i + 1));
      const flatAccs = await p.account.flat.fetchMultiple(flatPdas);
      const flats: FlatView[] = flatAccs
        .map((f, i) =>
          f ? { no: i + 1, owner: f.owner, totalPaid: Number(f.totalPaid.toString()) } : null,
        )
        .filter((x): x is FlatView => x !== null);

      const count = Number(apt.proposalCount.toString());
      const propPdas = Array.from({ length: count }, (_, i) => pda.proposal(demo.apartment, i));
      const propAccs = count ? await p.account.proposal.fetchMultiple(propPdas) : [];

      const myFlat = typeof role === "number" ? role : null;
      const voteAccs =
        myFlat && count
          ? await p.account.voteRecord.fetchMultiple(propPdas.map((pp) => pda.vote(pp, myFlat)))
          : [];

      const proposals: ProposalView[] = propAccs
        .map((acc, i) => {
          if (!acc) return null;
          const k = acc.kind;
          let kind: ProposalKindView;
          if (k.payment) {
            kind = {
              type: "payment",
              recipient: k.payment.recipient,
              amount: Number(k.payment.amount.toString()),
            };
          } else if (k.changeWallet) {
            kind = {
              type: "changeWallet",
              flatNo: k.changeWallet.flatNo,
              newOwner: k.changeWallet.newOwner,
            };
          } else {
            kind = { type: "changeManager", newManager: k.changeManager!.newManager };
          }
          const st = acc.status as Record<string, unknown>;
          const vote = voteAccs[i];
          return {
            address: propPdas[i],
            id: Number(acc.id.toString()),
            proposer: acc.proposer,
            kind,
            receiptHash: toHex(acc.receiptHash),
            description: acc.description,
            yes: acc.yesVotes,
            no: acc.noVotes,
            deadline: Number(acc.deadline.toString()),
            status: st.active ? "active" : st.executed ? "executed" : "cancelled",
            myVote: vote ? vote.approve : null,
          } as ProposalView;
        })
        .filter((x): x is ProposalView => x !== null)
        .reverse();

      setState({
        name: apt.name,
        manager: apt.manager,
        totalFlats: apt.totalFlats,
        threshold: Math.floor(apt.totalFlats / 2) + 1,
        vault: await tokenBalance(demo.vault),
        flats,
        proposals,
        fetchedAt: Date.now() / 1000,
      });
      setNetError(null);

      // Fetch receipt previews this browser doesn't have from the server.
      const toAsk = proposals
        .map((pp) => pp.receiptHash)
        .filter((h) => !askedReceipts.current.has(h));
      if (toAsk.length) {
        toAsk.forEach((h) => askedReceipts.current.add(h));
        fetchReceipts(toAsk).then(setReceipts);
      }
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (msg.includes("Account does not exist") || msg.includes("could not find account")) {
        // Network was reset: the old demo no longer exists on-chain
        setNetError("This demo building was not found on the network (a local validator may have been reset). Reset the demo and set it up again.");
      } else {
        setNetError(`Could not reach the Solana network (${RPC_URL}). Retrying…`);
      }
    }
  }, [demo, role]);

  // Poll the chain regularly (first read immediately).
  useEffect(() => {
    if (!demo) return;
    const first = setTimeout(refresh, 0);
    const t = setInterval(refresh, 4000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [demo, refresh]);

  // Verify every payment proposal's receipt file in this browser (re-try missing ones now and then).
  useEffect(() => {
    if (!state) return;
    const now = Date.now();
    for (const p of state.proposals) {
      if (p.kind.type !== "payment") continue;
      const h = p.receiptHash;
      const v = verifiedRef.current[h];
      if (verifying.current.has(h) || (v && (v.status !== "missing" || now - v.checkedAt < 15_000))) continue;
      verifying.current.add(h);
      verifyReceipt(h)
        .then((res) => {
          verifiedRef.current = { ...verifiedRef.current, [h]: res };
          setVerified(verifiedRef.current);
        })
        .finally(() => verifying.current.delete(h));
    }
  }, [state]);

  // Action runner: busy state + log + readable error
  const run = useCallback(
    async (label: string, fn: () => Promise<string | void>, okMsg: string) => {
      setBusy(label);
      try {
        const sig = await fn();
        log(okMsg, "ok", sig || undefined);
        await refresh();
        return true;
      } catch (e) {
        log(`${label}: ${explainError(e)}`, "err");
        return false;
      } finally {
        setBusy(null);
      }
    },
    [log, refresh],
  );

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  async function handleSetup() {
    setBusy("Setting up demo");
    try {
      const d = await setupDemo((msg, sig) => log(msg, sig ? "ok" : "info", sig));
      setDemo(d);
      setRole("manager");
    } catch (e) {
      log(`Setup failed: ${explainError(e)}`, "err");
    } finally {
      setBusy(null);
    }
  }

  function handleReset() {
    if (!confirm("Reset the demo? The demo wallets stored in this browser will be deleted.")) return;
    clearDemo();
    clearReceipts();
    setDemo(null);
    setState(null);
    setReceipts({});
    verifiedRef.current = {};
    setVerified({});
    setLogs([]);
  }

  async function vote(p: ProposalView, approve: boolean) {
    if (!demo || typeof role !== "number") return;
    const kp = demo.residents[role - 1];
    await run(
      "Vote",
      () =>
        programFor(kp)
          .methods.castVote(approve)
          .accountsPartial({
            voter: kp.publicKey,
            apartment: demo.apartment,
            proposal: p.address,
            flat: pda.flat(demo.apartment, role),
            voteRecord: pda.vote(p.address, role),
          })
          .rpc(),
      `Flat ${role} voted ${approve ? "YES" : "NO"} on proposal #${p.id}.`,
    );
  }

  async function execute(p: ProposalView) {
    if (!demo || !roleKeypair || !state) return;
    const kp = roleKeypair;
    await run(
      "Execute",
      async () => {
        const prog = programFor(kp);
        if (p.kind.type === "payment") {
          const ata = await getOrCreateAssociatedTokenAccount(connection, kp, demo.mint, p.kind.recipient);
          return prog.methods
            .executeProposal()
            .accountsPartial({
              executor: kp.publicKey,
              apartment: demo.apartment,
              proposal: p.address,
              vault: demo.vault,
              mint: demo.mint,
              recipientToken: ata.address,
              targetFlat: null,
              tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc();
        }
        return prog.methods
          .executeProposal()
          .accountsPartial({
            executor: kp.publicKey,
            apartment: demo.apartment,
            proposal: p.address,
            vault: null,
            mint: null,
            recipientToken: null,
            targetFlat: p.kind.type === "changeWallet" ? pda.flat(demo.apartment, p.kind.flatNo) : null,
            tokenProgram: null,
          })
          .rpc();
      },
      p.kind.type === "payment"
        ? `Proposal #${p.id} executed: ${formatTry(p.kind.amount)} paid out of the vault.`
        : `Proposal #${p.id} executed.`,
    );
  }

  async function cancel(p: ProposalView) {
    if (!demo || !roleKeypair) return;
    const kp = roleKeypair;
    await run(
      "Withdraw",
      () =>
        programFor(kp)
          .methods.cancelProposal()
          .accountsPartial({ caller: kp.publicKey, apartment: demo.apartment, proposal: p.address })
          .rpc(),
      `Proposal #${p.id} closed.`,
    );
  }

  async function createPayment(args: {
    recipient: PublicKey;
    amountKurus: number;
    hash: Uint8Array;
    description: string;
    stored: { original: string; info?: ReceiptInfo };
  }) {
    if (!demo) return false;
    // Store the receipt file first, so voters can fetch and verify it as soon as the proposal exists.
    await saveReceipt(toHex(args.hash), args.stored);
    const kp = demo.manager;
    const prog = programFor(kp);
    const apt = await prog.account.apartment.fetch(demo.apartment);
    const id = Number(apt.proposalCount.toString());
    const ok = await run(
      "Proposal",
      () =>
        prog.methods
          .createProposal(
            { payment: { recipient: args.recipient, amount: new BN(args.amountKurus) } },
            Array.from(args.hash),
            args.description,
          )
          .accountsPartial({
            proposer: kp.publicKey,
            apartment: demo.apartment,
            proposal: pda.proposal(demo.apartment, id),
            vault: demo.vault,
            proposerFlat: null,
          })
          .rpc(),
      `Payment proposal #${id} opened: ${formatTry(args.amountKurus)}. Now switch to the flats and vote.`,
    );
    if (ok) setReceipts(loadReceipts());
    return ok;
  }

  // --- Attack attempts (for the demo) ---

  async function attackWithdraw() {
    if (!demo || !state) return;
    const m = demo.manager;
    setBusy("Attack");
    log("The manager tries to transfer the vault straight into their own account…", "info");
    try {
      const ata = await getOrCreateAssociatedTokenAccount(connection, m, demo.mint, m.publicKey);
      const ix = createTransferInstruction(demo.vault, ata.address, m.publicKey, state.vault);
      await sendAndConfirmTransaction(connection, new Transaction().add(ix), [m]);
      log("UNEXPECTED: the transfer succeeded!", "err");
    } catch (e) {
      log(`Rejected ✓ The vault is owned by the program, so the manager's signature is worthless. (${explainError(e)})`, "ok");
    } finally {
      setBusy(null);
      refresh();
    }
  }

  async function attackFakeFlat() {
    if (!demo) return;
    const m = demo.manager;
    setBusy("Attack");
    log("The manager tries to add a fake 6th flat to gain an extra vote…", "info");
    try {
      await programFor(m)
        .methods.registerFlat(FLAT_COUNT + 1, Keypair.generate().publicKey)
        .accountsPartial({
          manager: m.publicKey,
          apartment: demo.apartment,
          flat: pda.flat(demo.apartment, FLAT_COUNT + 1),
        })
        .rpc();
      log("UNEXPECTED: the fake flat was added!", "err");
    } catch (e) {
      log(`Rejected ✓ ${explainError(e)}`, "ok");
    } finally {
      setBusy(null);
    }
  }

  // -------------------------------------------------------------------------
  // View
  // -------------------------------------------------------------------------

  // ETTN (e-invoice UUID) -> first payment proposal that used it, to catch re-photographed invoices.
  const ettnFirstUse: Record<string, number> = {};
  // Printed receipt identity (vendor + number + date + total, read by AI) -> first proposal using it.
  const contentFirstUse: Record<string, number> = {};
  for (const p of [...(state?.proposals ?? [])].sort((a, b) => a.id - b.id)) {
    if (p.kind.type !== "payment") continue;
    const v = verified[p.receiptHash];
    const ettn = v?.status === "verified" ? v.einv?.ettn : undefined;
    if (ettn && ettnFirstUse[ettn] === undefined) ettnFirstUse[ettn] = p.id;
    const key = receiptContentKey(receipts[p.receiptHash]?.info);
    if (key && contentFirstUse[key] === undefined) contentFirstUse[key] = p.id;
  }

  const supplierName = (pk: PublicKey) => {
    if (!demo) return short(pk);
    if (pk.equals(demo.manager.publicKey)) return REIMBURSEMENT_LABEL;
    const s = demo.suppliers.find((x) => x.keypair.publicKey.equals(pk));
    return s ? s.name : short(pk);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Header
        demo={demo}
        role={role}
        setRole={setRole}
        roleKeypair={roleKeypair}
        onReset={handleReset}
      />

      <main className="mx-auto grid max-w-7xl gap-6 px-4 py-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          {!demo && <SetupCard onSetup={handleSetup} busy={busy} />}

          {demo && netError && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
              {netError}
            </div>
          )}

          {demo && !state && !netError && (
            <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-500">
              Reading the building from Solana…
            </p>
          )}

          {demo && state && (
            <>
              <GuideCard state={state} role={role} setRole={setRole} />

              <Overview state={state} demo={demo} />

              {role === "manager" && (
                <NewPaymentCard
                  demo={demo}
                  vault={state.vault}
                  proposals={state.proposals}
                  ettnFirstUse={ettnFirstUse}
                  contentFirstUse={contentFirstUse}
                  busy={busy}
                  onCreate={createPayment}
                />
              )}

              <ProposalsList
                state={state}
                role={role}
                roleKeypair={roleKeypair}
                receipts={receipts}
                verified={verified}
                ettnFirstUse={ettnFirstUse}
                contentFirstUse={contentFirstUse}
                busy={busy}
                supplierName={supplierName}
                onVote={vote}
                onExecute={execute}
                onCancel={cancel}
              />

              <FlatsTable state={state} role={role} />

              {role === "manager" ? (
                <AttackCard busy={busy} onWithdraw={attackWithdraw} onFakeFlat={attackFakeFlat} />
              ) : (
                <p className="text-sm text-slate-500">
                  Want to see the contract stop a dishonest manager? Switch to{" "}
                  <button className="font-medium text-emerald-700 underline" onClick={() => setRole("manager")}>
                    Manager
                  </button>{" "}
                  and use the attack buttons at the bottom.
                </p>
              )}
            </>
          )}
        </div>

        <ActivityLog logs={logs} busy={busy} />
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

function Header(props: {
  demo: Demo | null;
  role: Role;
  setRole: (r: Role) => void;
  roleKeypair: Keypair | null;
  onReset: () => void;
}) {
  const { demo, role, setRole, roleKeypair, onReset } = props;
  const roles: { key: Role; label: string; title: string }[] = [
    { key: "manager", label: "Manager", title: "Proposes payments; cannot spend alone" },
    ...Array.from({ length: FLAT_COUNT }, (_, i) => ({
      key: (i + 1) as Role,
      label: `Flat ${i + 1}`,
      title: `Resident of flat ${i + 1}: one vote`,
    })),
    { key: "observer", label: "Auditor", title: "Read-only view, anyone can do this" },
  ];
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4">
        <Link href="/" className="flex items-center gap-3" title="Back to the overview">
          <Logo />
          <div>
            <h1 className="text-lg font-bold leading-tight">Şeffaf Apartman</h1>
            <p className="text-xs text-slate-500">Transparent apartment dues on Solana</p>
          </div>
          <span
            className={`ml-2 rounded-full px-2 py-0.5 text-xs font-medium ${
              IS_LOCAL ? "bg-violet-100 text-violet-800" : "bg-sky-100 text-sky-800"
            }`}
          >
            {IS_LOCAL ? "Local Solana validator" : "Solana Devnet"}
          </span>
        </Link>

        {demo && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500">Acting as:</span>
            <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1" role="tablist">
              {roles.map((r) => (
                <button
                  key={String(r.key)}
                  role="tab"
                  aria-selected={role === r.key}
                  title={r.title}
                  onClick={() => setRole(r.key)}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    role === r.key ? "bg-white text-emerald-800 shadow" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            {roleKeypair && (
              <a
                href={explorerAddress(roleKeypair.publicKey.toBase58())}
                target="_blank"
                rel="noreferrer"
                title="This role's wallet on Solana Explorer"
                className="font-mono text-xs text-slate-500 underline decoration-dotted"
              >
                {short(roleKeypair.publicKey)}
              </a>
            )}
            <button onClick={onReset} className="ml-2 text-xs text-slate-400 hover:text-red-600">
              Reset demo
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

function SetupCard({ onSetup, busy }: { onSetup: () => void; busy: string | null }) {
  const steps = [
    ["Wallets", "A manager and 5 residents get fresh devnet wallets, funded with test SOL."],
    ["Test lira", "A tTRY token is created (stands in for Turkish lira; 1 tTRY = ₺1)."],
    ["Shared vault", "The apartment and its vault are created. The vault's owner is the program, not a person."],
    ["Flats + lock", "5 flats are registered and setup is locked, so no fake flats can be added later."],
    ["Dues", "Each flat pays 1,000 tTRY into the vault."],
  ];
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Live demo · Solana devnet</p>
      <h2 className="mt-1 text-2xl font-bold">Set up a demo building</h2>
      <p className="mt-2 max-w-2xl text-slate-600">
        One click creates a 5-flat building with real Solana transactions. No wallet, sign-up or
        crypto needed: demo keys stay in your browser and only hold worthless test tokens.
      </p>
      <ol className="mt-5 grid gap-3 sm:grid-cols-2">
        {steps.map(([t, d], i) => (
          <li key={t} className="flex gap-3 rounded-xl bg-slate-50 p-3 text-sm">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-700 text-xs font-bold text-white">
              {i + 1}
            </span>
            <span>
              <b className="text-slate-900">{t}.</b> <span className="text-slate-600">{d}</span>
            </span>
          </li>
        ))}
      </ol>
      <button
        onClick={onSetup}
        disabled={!!busy}
        className="mt-6 rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
      >
        {busy ? "Setting up… (about 30–60 s, watch the log →)" : "Set up demo building"}
      </button>
    </section>
  );
}

/** Tells the visitor what to do next, based on what is on-chain right now. */
function GuideCard({ state, role, setRole }: { state: ChainState; role: Role; setRole: (r: Role) => void }) {
  const active = state.proposals.find((p) => p.status === "active" && p.kind.type === "payment");
  const executed = state.proposals.some((p) => p.status === "executed");

  let step = 1;
  let title = "As the Manager, propose a payment with a receipt";
  let body: React.ReactNode = (
    <>
      Click <b>Use a sample receipt</b> below (or upload your own photo), check the amount and open the
      proposal. The receipt&apos;s fingerprint goes on-chain.
    </>
  );
  let action: React.ReactNode =
    role !== "manager" ? <GuideButton onClick={() => setRole("manager")}>Switch to Manager</GuideButton> : null;

  if (active) {
    const passed = active.yes >= state.threshold;
    if (!passed) {
      const need = state.threshold - active.yes;
      step = 2;
      title = `Vote as the residents: ${need} more approval${need === 1 ? "" : "s"} needed`;
      body = (
        <>
          Money leaves the vault only when <b>{state.threshold} of {state.totalFlats}</b> flats approve. Switch to
          a flat, review the receipt and press <b>Approve</b>, then switch to the next flat.
        </>
      );
      const nextFlat = typeof role === "number" ? (role % FLAT_COUNT) + 1 : 1;
      action = <GuideButton onClick={() => setRole(nextFlat)}>Switch to Flat {nextFlat}</GuideButton>;
    } else {
      step = 3;
      title = "Majority reached: execute the payment";
      body = (
        <>
          Anyone with a role can press <b>Pay now</b>. The program checks the votes again and sends the
          money directly to the supplier, never to the manager.
        </>
      );
      action = role === "observer" ? <GuideButton onClick={() => setRole("manager")}>Switch to Manager</GuideButton> : null;
    }
  } else if (executed) {
    step = 4;
    title = "Done. Now verify it yourself, or try to cheat";
    body = (
      <>
        Open any transaction from the log in Solana Explorer, or as the Manager try the attack buttons at the
        bottom: the contract rejects them.
      </>
    );
    action = role !== "manager" ? <GuideButton onClick={() => setRole("manager")}>Try the attacks</GuideButton> : null;
  }

  return (
    <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
      <div className="flex gap-1.5" aria-label={`Step ${step} of 4`}>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-2 w-6 rounded-full ${i <= step ? "bg-emerald-600" : "bg-emerald-200"}`} />
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Step {step} of 4</p>
        <p className="font-semibold text-emerald-950">{title}</p>
        <p className="text-sm text-emerald-900">{body}</p>
      </div>
      {action}
    </section>
  );
}

function GuideButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
    >
      {children} →
    </button>
  );
}

function Overview({ state, demo }: { state: ChainState; demo: Demo }) {
  const paid = state.flats.reduce((s, f) => s + f.totalPaid, 0);
  const spent = state.proposals
    .filter((p) => p.status === "executed" && p.kind.type === "payment")
    .reduce((s, p) => s + (p.kind.type === "payment" ? p.kind.amount : 0), 0);
  return (
    <section className="grid gap-4 md:grid-cols-3">
      <div className="rounded-2xl bg-emerald-800 p-6 text-white shadow-sm md:col-span-1">
        <p className="text-sm text-emerald-100">Shared vault · {state.name}</p>
        <p className="mt-2 text-3xl font-bold tabular-nums">{formatTry(state.vault)}</p>
        <a
          href={explorerAddress(demo.vault.toBase58())}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-block text-xs text-emerald-100 underline decoration-dotted"
        >
          Verify the vault on Solana Explorer →
        </a>
      </div>
      <Stat label="Dues collected" value={formatTry(paid)} />
      <Stat label="Approved and spent" value={formatTry(spent)} />
      <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600 md:col-span-3">
        <b className="text-slate-900">The rule:</b> money leaves the vault only with approval from{" "}
        <b className="text-slate-900">
          at least {state.threshold} of {state.totalFlats} flats
        </b>
        . The vault is owned by a program, so <b className="text-slate-900">nobody, not even the manager</b>,
        can withdraw on their own.
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

// --- New payment proposal ---

function NewPaymentCard(props: {
  demo: Demo;
  vault: number;
  proposals: ProposalView[];
  ettnFirstUse: Record<string, number>;
  contentFirstUse: Record<string, number>;
  busy: string | null;
  onCreate: (a: {
    recipient: PublicKey;
    amountKurus: number;
    hash: Uint8Array;
    description: string;
    stored: { original: string; info?: ReceiptInfo };
  }) => Promise<boolean | undefined>;
}) {
  const { demo, vault, proposals, ettnFirstUse, contentFirstUse, busy, onCreate } = props;
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>("");
  const [hash, setHash] = useState<Uint8Array | null>(null);
  const [ai, setAi] = useState<ReceiptInfo | null>(null);
  const [aiMsg, setAiMsg] = useState<string>("");
  const [reading, setReading] = useState(false);
  const [recipient, setRecipient] = useState<string>(demo.suppliers[0].keypair.publicKey.toBase58());
  const [amount, setAmount] = useState<string>("");
  const [description, setDescription] = useState<string>("");
  const [einv, setEinv] = useState<EInvoice | null>(null);
  const [qrState, setQrState] = useState<"idle" | "reading" | "none" | "found">("idle");

  const hashHex = hash ? toHex(hash) : "";
  const usedIn = hashHex ? proposals.find((p) => p.receiptHash === hashHex) : undefined;
  const duplicate = !!usedIn;
  const toManager = recipient === demo.manager.publicKey.toBase58();
  const amountKurus = Math.round(parseFloat(amount.replace(",", ".")) * KURUS) || 0;
  const tooMuch = amountKurus > vault;
  const descBytes = new TextEncoder().encode(description).length;
  const ettnUsedIn = einv ? ettnFirstUse[einv.ettn] : undefined;
  const contentKey = receiptContentKey(ai ?? undefined);
  const contentUsedIn = contentKey ? contentFirstUse[contentKey] : undefined;
  // Without AI we can't read the receipt, but the same amount to the same recipient is a strong hint.
  const sameAmountAs =
    amountKurus > 0
      ? proposals.find(
          (p) =>
            p.kind.type === "payment" &&
            p.status === "active" &&
            p.kind.amount === amountKurus &&
            p.kind.recipient.toBase58() === recipient,
        )
      : undefined;
  const recipientSupplier = demo.suppliers.find((s) => s.keypair.publicKey.toBase58() === recipient);
  const recipientMismatch =
    !!ai && !!recipientSupplier && !(SUPPLIER_CATEGORIES[recipientSupplier.name] ?? []).includes(ai.category);
  const payeeName = recipientSupplier?.name ?? REIMBURSEMENT_LABEL;
  const checks = einv
    ? checkEInvoice(einv, {
        amountTry: amountKurus / KURUS,
        usedIn: ettnUsedIn,
        buyerTaxId: APARTMENT_TAX_ID,
        // Reimbursements pay the manager back for an invoice from any seller: no seller = payee rule.
        payeeTaxId: toManager ? undefined : recipientSupplier ? (SUPPLIER_TAX_IDS[recipientSupplier.name] ?? null) : null,
        payeeName,
      })
    : [];
  const reimbursedThisMonth = toManager
    ? reimbursedInMonth(proposals, demo.manager.publicKey, monthOf(Date.now() / 1000 + VOTING_PERIOD))
    : 0;
  const blockedReasons = blockingFailures(checks).map((c) => c.detail);
  if (toManager && hash && qrState === "none") {
    blockedReasons.push("An expense reimbursement needs an e-invoice with a QR code");
  }
  if (toManager && amountKurus > 0 && reimbursedThisMonth + amountKurus > MONTHLY_REIMBURSEMENT_LIMIT) {
    blockedReasons.push(
      `Monthly reimbursement limit: ${formatTry(reimbursedThisMonth)} already requested this month, max ${formatTry(MONTHLY_REIMBURSEMENT_LIMIT)}`,
    );
  }

  /** Normalises the photo into the canonical receipt file; returns that file. */
  async function onFile(raw: File | null): Promise<File | null> {
    setAi(null);
    setAiMsg("");
    setEinv(null);
    setQrState("idle");
    if (!raw) {
      setFile(null);
      setPreview("");
      setHash(null);
      return null;
    }
    // This exact file is hashed on-chain, stored, and re-verified by every voter.
    const f = await normalizeReceiptImage(raw);
    setFile(f);
    setHash(await sha256(f));
    setPreview(await blobToDataUrl(f));
    setQrState("reading");
    const text = await decodeQrFromImage(f).catch(() => null);
    const parsed = text ? parseEInvoiceQr(text) : null;
    setEinv(parsed);
    setQrState(parsed ? "found" : "none");
    return f;
  }

  async function loadSample(kind: "genuine" | "fake" = "genuine") {
    const s = await makeSampleReceipt(kind, SUPPLIER_TAX_IDS[demo.suppliers[0].name], APARTMENT_TAX_ID);
    const f = await onFile(s.file);
    // Pre-fill from what is printed, so the flow also works without AI; AI reading overwrites it.
    setAmount(String(s.totalTry));
    setDescription(s.description);
    setRecipient(demo.suppliers[0].keypair.publicKey.toBase58());
    readWithAi(f);
  }

  async function readWithAi(f: File | null = file) {
    if (!f) return;
    setReading(true);
    setAiMsg("AI is reading the receipt…");
    try {
      // Send the exact receipt file, so the server can record the reading under its on-chain hash.
      const dataUrl = await blobToDataUrl(f);
      const res = await fetch("/api/receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: dataUrl.split(",")[1], mediaType: "image/jpeg" }),
      });
      const data = await res.json();
      if (data.configured === false) {
        setAiMsg("AI receipt reading is switched off on this public demo. Fill in or check the fields by hand.");
      } else if (data.error) {
        setAiMsg(`${data.error} You can fill in the fields by hand.`);
      } else {
        const r = normalizeInfo(data.receipt)!;
        setAi(r);
        setAiMsg("");
        if (r.total) setAmount(String(r.total));
        setDescription((r.description || `${r.vendor} - ${CATEGORY_LABELS[r.category] ?? r.category}`).slice(0, 180));
        const match = demo.suppliers.find((s) => SUPPLIER_CATEGORIES[s.name]?.includes(r.category));
        if (match) setRecipient(match.keypair.publicKey.toBase58());
      }
    } catch {
      setAiMsg("Could not read the receipt. You can fill in the fields by hand.");
    } finally {
      setReading(false);
    }
  }

  async function submit() {
    if (!hash || !amountKurus) return;
    const ok = await onCreate({
      recipient: new PublicKey(recipient),
      amountKurus,
      hash,
      description,
      stored: { original: preview, info: ai ?? undefined },
    });
    if (ok) {
      setEinv(null);
      setQrState("idle");
      setFile(null);
      setPreview("");
      setHash(null);
      setAi(null);
      setAmount("");
      setDescription("");
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">New payment proposal</h2>
          <p className="text-sm text-slate-500">
            Attach the receipt. Its fingerprint (SHA-256) is written on-chain, so it can&apos;t be swapped later.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <button
            onClick={() => loadSample("genuine")}
            disabled={reading}
            className="rounded-lg border border-violet-300 bg-violet-50 px-3 py-2 text-sm font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-50"
          >
            Use a sample receipt
          </button>
          <button
            onClick={() => loadSample("fake")}
            disabled={reading}
            className="text-xs text-slate-500 underline decoration-dotted hover:text-red-700"
          >
            or try a tampered one
          </button>
        </div>
      </div>

      <div className="mt-4 grid gap-6 md:grid-cols-[200px_1fr]">
        <div>
          <label className="grid aspect-[3/4] cursor-pointer place-items-center overflow-hidden rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-center text-sm text-slate-500 hover:border-emerald-600">
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="Receipt" className="h-full w-full object-cover" />
            ) : (
              <span className="p-4">
                Click to choose a receipt photo
                <br />
                <span className="text-xs text-slate-400">JPG, PNG or WebP</span>
              </span>
            )}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => onFile(e.target.files?.[0] ?? null)}
            />
          </label>
          {hashHex && (
            <p className="mt-2 break-all font-mono text-[10px] text-slate-400">SHA-256: {hashHex}</p>
          )}
          {file && (
            <button
              onClick={() => readWithAi()}
              disabled={reading}
              className="mt-3 w-full rounded-lg bg-violet-700 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
            >
              {reading ? "Reading…" : "Read receipt with AI"}
            </button>
          )}
        </div>

        <div className="space-y-3">
          {aiMsg && <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">{aiMsg}</p>}
          {ai && <AiSummary info={ai} />}
          {file && <EInvoicePanel state={qrState} einv={einv} checks={checks} />}
          {contentUsedIn !== undefined && (
            <Warn>
              Not allowed: this is the same receipt as proposal #{contentUsedIn} (same receipt number, date and total),
              even though the photo is different.
            </Warn>
          )}
          {contentUsedIn === undefined && sameAmountAs && (
            <Warn>
              Possible duplicate: proposal #{sameAmountAs.id} already asks {formatTry(amountKurus)} for the same
              recipient. If this is the same receipt, don&apos;t submit it. Residents will see this warning.
            </Warn>
          )}
          {recipientMismatch && recipientSupplier && ai && (
            <Warn>
              The receipt is from {ai.vendor || "another vendor"} ({CATEGORY_LABELS[ai.category] ?? ai.category}), but the
              payment goes to {recipientSupplier.name}.
            </Warn>
          )}
          {usedIn && (
            <Warn>
              Not allowed: this receipt was already used in proposal #{usedIn.id}. The same receipt can&apos;t be
              submitted or paid twice. Choose a different receipt.
            </Warn>
          )}

          <Field label="Pay to">
            <select
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            >
              {demo.suppliers.map((s) => (
                <option key={s.name} value={s.keypair.publicKey.toBase58()}>
                  {s.name} · VKN {SUPPLIER_TAX_IDS[s.name] ?? "none"} ({short(s.keypair.publicKey)})
                </option>
              ))}
              <option value={demo.manager.publicKey.toBase58()}>{REIMBURSEMENT_LABEL} (to the manager&apos;s wallet)</option>
            </select>
          </Field>
          {toManager && (
            <Warn>
              Reimbursement: the money goes to the manager&apos;s own wallet. It needs an e-invoice with a QR code addressed
              to the building, can&apos;t exceed the invoice total, and is capped at {formatTry(MONTHLY_REIMBURSEMENT_LIMIT)}{" "}
              per month ({formatTry(reimbursedThisMonth)} used). Residents will see this warning when voting.
            </Warn>
          )}

          <Field label="Amount (tTRY)">
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 1200"
              inputMode="decimal"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </Field>
          {tooMuch && <Warn>The vault doesn&apos;t hold that much ({formatTry(vault)}).</Warn>}

          <Field label={`Description (${descBytes}/200 bytes)`}>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. November elevator maintenance"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </Field>

          <button
            onClick={submit}
            disabled={!!busy || !hash || !amountKurus || tooMuch || descBytes > 200 || duplicate || contentUsedIn !== undefined || blockedReasons.length > 0}
            className="rounded-xl bg-emerald-700 px-5 py-2.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
          >
            Open proposal for voting
          </button>
          {!hash && <p className="text-xs text-slate-400">A receipt is required to open a payment proposal.</p>}
          {blockedReasons.length > 0 && (
            <p className="text-xs font-medium text-red-700">Blocked: {blockedReasons.join(" · ")}</p>
          )}
        </div>
      </div>
    </section>
  );
}

function AiSummary({ info }: { info: ReceiptInfo }) {
  return (
    <div className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm">
      <p className="font-semibold text-violet-900">What the AI read</p>
      <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-violet-900">
        <dt className="text-violet-600">Vendor</dt>
        <dd>{info.vendor || "-"}</dd>
        <dt className="text-violet-600">Date</dt>
        <dd>{info.date || "-"}</dd>
        <dt className="text-violet-600">Total / VAT</dt>
        <dd>
          ₺{info.total} / ₺{info.vat}
        </dd>
        <dt className="text-violet-600">Category</dt>
        <dd>{CATEGORY_LABELS[info.category] ?? info.category}</dd>
        <dt className="text-violet-600">e-Invoice QR code</dt>
        <dd>{info.e_invoice_qr ? "Present" : "Not visible"}</dd>
      </dl>
      {info.items.length > 0 && (
        <ul className="mt-2 list-inside list-disc text-violet-900">
          {info.items.map((k, i) => (
            <li key={i}>
              {k.name}: ₺{k.amount}
            </li>
          ))}
        </ul>
      )}
      {info.warnings.map((w, i) => (
        <p key={i} className="mt-2 rounded bg-amber-100 px-2 py-1 text-amber-900">
          ⚠ {w}
        </p>
      ))}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
      ⚠ {children}
    </p>
  );
}

// --- Proposals ---

function ProposalsList(props: {
  state: ChainState;
  role: Role;
  roleKeypair: Keypair | null;
  receipts: Record<string, StoredReceipt>;
  verified: Record<string, VerifiedReceipt>;
  ettnFirstUse: Record<string, number>;
  contentFirstUse: Record<string, number>;
  busy: string | null;
  supplierName: (pk: PublicKey) => string;
  onVote: (p: ProposalView, approve: boolean) => void;
  onExecute: (p: ProposalView) => void;
  onCancel: (p: ProposalView) => void;
}) {
  const {
    state,
    role,
    roleKeypair,
    receipts,
    verified,
    ettnFirstUse,
    contentFirstUse,
    busy,
    supplierName,
    onVote,
    onExecute,
    onCancel,
  } = props;
  const now = state.fetchedAt;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold">Proposals</h2>
      {state.proposals.length === 0 && (
        <p className="mt-2 text-sm text-slate-500">
          No proposals yet. As the Manager, attach a receipt and open a payment proposal.
        </p>
      )}
      <div className="mt-4 space-y-4">
        {state.proposals.map((p) => {
          const stored = receipts[p.receiptHash];
          const passed = p.yes >= state.threshold;
          const expired = now > p.deadline;
          const isMine = roleKeypair && p.proposer.equals(roleKeypair.publicKey);
          const toManager = p.kind.type === "payment" && p.kind.recipient.equals(state.manager);
          // Same receipt as an earlier payment proposal (e.g. submitted without this app).
          const duplicateOf =
            p.kind.type === "payment"
              ? state.proposals.find((q) => q.kind.type === "payment" && q.id < p.id && q.receiptHash === p.receiptHash)
              : undefined;
          // e-invoice QR checks, run here on the receipt file this browser verified against the chain.
          const ver = verified[p.receiptHash];
          const einv = ver?.status === "verified" ? ver.einv : null;
          const firstUse = einv ? ettnFirstUse[einv.ettn] : undefined;
          const ettnDuplicateOf = firstUse !== undefined && firstUse < p.id ? firstUse : undefined;
          const payeeName = p.kind.type === "payment" ? supplierName(p.kind.recipient) : "";
          const payeeTaxId =
            p.kind.type === "payment" && !toManager ? (SUPPLIER_TAX_IDS[payeeName] ?? null) : undefined;
          const proposalChecks =
            einv && p.kind.type === "payment"
              ? checkEInvoice(einv, {
                  amountTry: p.kind.amount / KURUS,
                  usedIn: ettnDuplicateOf,
                  buyerTaxId: APARTMENT_TAX_ID,
                  payeeTaxId,
                  payeeName,
                })
              : null;
          // Reimbursement rules, re-checked for voters.
          const reimbursedBefore =
            toManager && p.kind.type === "payment"
              ? reimbursedInMonth(state.proposals, state.manager, monthOf(p.deadline), p.id)
              : 0;
          const overMonthlyLimit =
            toManager && p.kind.type === "payment" && reimbursedBefore + p.kind.amount > MONTHLY_REIMBURSEMENT_LIMIT;
          const reimbursementWithoutQr = toManager && ver?.status === "verified" && !einv;
          // A verified receipt file without an e-invoice QR can't be checked automatically.
          const unverified = p.kind.type === "payment" && ver?.status === "verified" && !einv;
          const contentKey = receiptContentKey(stored?.info);
          const contentFirst = contentKey ? contentFirstUse[contentKey] : undefined;
          const contentDuplicateOf = contentFirst !== undefined && contentFirst < p.id ? contentFirst : undefined;
          const pay = p.kind.type === "payment" ? p.kind : null;
          const sameAmountAs = pay
            ? state.proposals.find(
                (q) =>
                  q.kind.type === "payment" &&
                  q.id < p.id &&
                  q.status === "active" &&
                  q.kind.amount === pay.amount &&
                  q.kind.recipient.equals(pay.recipient),
              )
            : undefined;
          const blockApprove =
            !!duplicateOf ||
            ettnDuplicateOf !== undefined ||
            contentDuplicateOf !== undefined ||
            ver?.status === "mismatch" ||
            overMonthlyLimit ||
            reimbursementWithoutQr ||
            (proposalChecks ? blockingFailures(proposalChecks).length > 0 : false);
          return (
            <article key={p.address.toBase58()} className="rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-start gap-4">
                {ver?.status === "verified" && ver.url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={ver.url}
                    alt="Receipt"
                    className="h-28 w-20 rounded-lg border border-slate-200 object-cover"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400">#{p.id}</span>
                    <StatusBadge status={p.status} passed={passed} expired={expired} />
                    {unverified && <UnverifiedTag />}
                  </div>
                  <h3 className="mt-1 font-semibold">
                    {p.kind.type === "payment" && (
                      <>
                        {formatTry(p.kind.amount)} → {supplierName(p.kind.recipient)}
                      </>
                    )}
                    {p.kind.type === "changeWallet" && <>Change wallet of flat {p.kind.flatNo}</>}
                    {p.kind.type === "changeManager" && <>Change manager → {short(p.kind.newManager)}</>}
                  </h3>
                  <p className="text-sm text-slate-600">{p.description}</p>
                  {toManager && (
                    <Warn>Expense reimbursement: the money will go to the manager&apos;s wallet, not to a supplier.</Warn>
                  )}
                  {overMonthlyLimit && (
                    <Warn>
                      Over the monthly reimbursement limit: {formatTry(reimbursedBefore)} already requested this month, max{" "}
                      {formatTry(MONTHLY_REIMBURSEMENT_LIMIT)}. Approving is blocked.
                    </Warn>
                  )}
                  {reimbursementWithoutQr && (
                    <Warn>A reimbursement needs an e-invoice with a QR code. Approving is blocked.</Warn>
                  )}
                  {contentDuplicateOf !== undefined && !duplicateOf && (
                    <Warn>
                      Same receipt as proposal #{contentDuplicateOf}: receipt number, date and total match. Approving is
                      blocked here; residents should reject it.
                    </Warn>
                  )}
                  {!duplicateOf && contentDuplicateOf === undefined && ettnDuplicateOf === undefined && sameAmountAs && (
                    <Warn>
                      Possible duplicate of proposal #{sameAmountAs.id}: same amount, same recipient. Compare the two
                      receipts before approving.
                    </Warn>
                  )}
                  {duplicateOf && (
                    <Warn>
                      Duplicate receipt: the same receipt was already used in proposal #{duplicateOf.id}. Approving is
                      blocked here; residents should reject it.
                    </Warn>
                  )}
                  {stored?.info?.warnings?.map((w, i) => (
                    <p key={i} className="mt-1 text-xs text-amber-800">
                      ⚠ AI warning: {w}
                    </p>
                  ))}
                  {p.kind.type === "payment" && (
                    <ReceiptVerification ver={ver} hash={p.receiptHash} active={p.status === "active"} />
                  )}
                  {p.kind.type === "payment" && ver?.status === "verified" && <EInvoiceBadge checks={proposalChecks} />}
                </div>

                <div className="w-full sm:w-56">
                  <VoteBar yes={p.yes} no={p.no} total={state.totalFlats} threshold={state.threshold} />
                  <p className="mt-1 text-xs text-slate-500">
                    {p.yes} yes · {p.no} no · {state.threshold} needed
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {typeof role === "number" && p.status === "active" && !expired && p.myVote === null && (
                      <>
                        <button
                          onClick={() => onVote(p, true)}
                          disabled={!!busy || blockApprove}
                          title={blockApprove ? "This receipt was already used in another proposal" : undefined}
                          className="rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => onVote(p, false)}
                          disabled={!!busy}
                          className="rounded-lg bg-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-800 hover:bg-slate-300 disabled:opacity-40"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {typeof role === "number" && p.myVote !== null && (
                      <span className="text-sm text-slate-600">
                        Your vote: <b>{p.myVote ? "Yes" : "No"}</b>
                      </span>
                    )}
                    {role === "manager" && p.status === "active" && !passed && (
                      <span className="text-xs text-slate-500">Managers don&apos;t vote. Switch to a flat.</span>
                    )}
                    {roleKeypair && p.status === "active" && passed && (
                      <button
                        onClick={() => onExecute(p)}
                        disabled={!!busy}
                        className="rounded-lg bg-violet-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-40"
                      >
                        {p.kind.type === "payment" ? "Pay now" : "Execute"}
                      </button>
                    )}
                    {isMine && p.status === "active" && (
                      <button
                        onClick={() => onCancel(p)}
                        disabled={!!busy}
                        className="text-xs text-slate-400 hover:text-red-600"
                      >
                        Withdraw
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

const CHECK_ICON = { ok: "✓", warn: "⚠", fail: "✗" } as const;
const CHECK_COLOR = { ok: "text-emerald-700", warn: "text-amber-700", fail: "text-red-700" } as const;

/** Result of the e-Arşiv QR checks while the manager prepares a proposal. */
function EInvoicePanel({
  state,
  einv,
  checks,
}: {
  state: "idle" | "reading" | "none" | "found";
  einv: EInvoice | null;
  checks: Check[];
}) {
  if (state === "idle") return null;
  if (state === "reading")
    return <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-600">Looking for the e-invoice QR code…</p>;
  if (state === "none" || !einv)
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
        <UnverifiedTag />
        <p className="mt-1">
          No e-Arşiv / e-Fatura QR code found, so the seller, amount and invoice can&apos;t be checked. Residents will see
          this receipt marked <b>Unverified</b> when they vote.
        </p>
      </div>
    );
  const overall = summarize(checks);
  const box =
    overall === "ok"
      ? "border-emerald-200 bg-emerald-50"
      : overall === "warn"
        ? "border-amber-200 bg-amber-50"
        : "border-red-200 bg-red-50";
  return (
    <div className={`rounded-xl border p-3 text-sm ${box}`}>
      <p className="font-semibold text-slate-900">
        {overall === "ok"
          ? "✓ e-Invoice QR verified"
          : overall === "warn"
            ? "⚠ e-Invoice QR read, with warnings"
            : "✗ e-Invoice QR failed the checks: this receipt looks fake or altered"}
      </p>
      <ul className="mt-2 space-y-1">
        {checks.map((c) => (
          <li key={c.label} className="flex gap-2">
            <span className={`w-4 shrink-0 font-bold ${CHECK_COLOR[c.status]}`}>{CHECK_ICON[c.status]}</span>
            <span>
              <b className="font-medium text-slate-800">{c.label}:</b> <span className="text-slate-600">{c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-500">
        Offline checks of the official QR data (tax-id checksum, totals, date, invoice id). Confirming the invoice with
        the Revenue Administration (GİB) is on the roadmap.
      </p>
    </div>
  );
}

/** Red label for receipts without an e-invoice QR code. */
function UnverifiedTag() {
  return (
    <span
      className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white"
      title="No e-invoice QR code: seller, amount and invoice can't be checked automatically"
    >
      Unverified receipt
    </span>
  );
}

/** Compact e-invoice verdict shown to voters on each payment proposal. */
function EInvoiceBadge({ checks }: { checks: Check[] | null }) {
  if (!checks)
    return (
      <p className="mt-1 text-xs font-medium text-red-700">
        No e-invoice QR code: seller, amount and invoice can&apos;t be checked. Look at the receipt carefully.
      </p>
    );
  const overall = summarize(checks);
  const bad = checks.filter((c) => c.status !== "ok");
  return (
    <div className={`mt-1 text-xs font-medium ${CHECK_COLOR[overall]}`}>
      {overall === "ok" ? (
        <p>
          ✓ e-Invoice QR verified ({checks.length}/{checks.length} checks passed)
        </p>
      ) : (
        bad.map((c) => (
          <p key={c.label}>
            {CHECK_ICON[c.status]} {c.label}: {c.detail}
          </p>
        ))
      )}
    </div>
  );
}

/** Shows whether this browser verified the proposal's receipt file against the on-chain hash. */
function ReceiptVerification({ ver, hash, active }: { ver?: VerifiedReceipt; hash: string; active: boolean }) {
  const fingerprint = <span className="font-mono text-[10px] text-slate-400">SHA-256 {hash.slice(0, 16)}…</span>;
  if (!ver)
    return <p className="mt-1 text-xs text-slate-500">Verifying the receipt file against the on-chain fingerprint… {fingerprint}</p>;
  if (ver.status === "verified")
    return (
      <p className="mt-1 text-xs font-medium text-emerald-700">
        ✓ Receipt file matches the on-chain fingerprint{" "}
        <a href={ver.url} download={`receipt-${hash.slice(0, 12)}.jpg`} className="font-normal underline decoration-dotted">
          download it
        </a>{" "}
        {fingerprint}
      </p>
    );
  if (ver.status === "mismatch")
    return (
      <Warn>
        The stored receipt file does NOT match the fingerprint on-chain. It may have been swapped: approving is blocked
        here.
      </Warn>
    );
  return (
    <p className="mt-1 text-xs font-medium text-amber-800">
      ⚠ The receipt file isn&apos;t available, so it can&apos;t be verified.{active ? " Ask for it before approving." : ""}{" "}
      {fingerprint}
    </p>
  );
}

function StatusBadge({ status, passed, expired }: { status: ProposalView["status"]; passed: boolean; expired: boolean }) {
  const map = {
    executed: ["Paid / executed", "bg-emerald-100 text-emerald-800"],
    cancelled: ["Closed", "bg-slate-200 text-slate-600"],
    passed: ["Approved, ready to execute", "bg-violet-100 text-violet-800"],
    expired: ["Voting ended", "bg-slate-200 text-slate-600"],
    active: ["Voting", "bg-amber-100 text-amber-800"],
  } as const;
  const key = status !== "active" ? status : passed ? "passed" : expired ? "expired" : "active";
  const [label, cls] = map[key];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{label}</span>;
}

function VoteBar({ yes, no, total, threshold }: { yes: number; no: number; total: number; threshold: number }) {
  return (
    <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-100">
      <div className="absolute inset-y-0 left-0 bg-emerald-600" style={{ width: `${(yes / total) * 100}%` }} />
      <div
        className="absolute inset-y-0 bg-red-400"
        style={{ left: `${(yes / total) * 100}%`, width: `${(no / total) * 100}%` }}
      />
      <div
        className="absolute inset-y-0 w-0.5 bg-slate-900"
        style={{ left: `${(threshold / total) * 100}%` }}
        title="Approval threshold"
      />
    </div>
  );
}

// --- Flats ---

function FlatsTable({ state, role }: { state: ChainState; role: Role }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold">Flats</h2>
      <table className="mt-3 w-full text-sm">
        <thead className="text-left text-slate-500">
          <tr>
            <th className="py-2">Flat</th>
            <th>Wallet</th>
            <th className="text-right">Dues paid</th>
          </tr>
        </thead>
        <tbody>
          {state.flats.map((f) => (
            <tr key={f.no} className={`border-t border-slate-100 ${role === f.no ? "bg-emerald-50" : ""}`}>
              <td className="py-2 font-medium">
                Flat {f.no} {role === f.no && <span className="text-xs text-emerald-700">(you)</span>}
              </td>
              <td>
                <a
                  href={explorerAddress(f.owner.toBase58())}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-xs text-slate-600 underline decoration-dotted"
                >
                  {short(f.owner)}
                </a>
              </td>
              <td className="text-right tabular-nums">{formatTry(f.totalPaid)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// --- Attack attempts ---

function AttackCard({ busy, onWithdraw, onFakeFlat }: { busy: string | null; onWithdraw: () => void; onFakeFlat: () => void }) {
  return (
    <section className="rounded-2xl border border-red-200 bg-red-50 p-6">
      <h2 className="text-lg font-bold text-red-900">Dishonest manager test</h2>
      <p className="text-sm text-red-800">
        Try to cheat the system. These are real transactions signed by the manager&apos;s key; the program
        must reject them. The result appears in the activity log.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          onClick={onWithdraw}
          disabled={!!busy}
          className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-40"
        >
          Withdraw the vault directly
        </button>
        <button
          onClick={onFakeFlat}
          disabled={!!busy}
          className="rounded-xl border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-100 disabled:opacity-40"
        >
          Add a fake 6th flat
        </button>
      </div>
    </section>
  );
}

// --- Activity log ---

function ActivityLog({ logs, busy }: { logs: LogEntry[]; busy: string | null }) {
  return (
    <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:sticky lg:top-6">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">Activity log</h2>
        {busy && <span className="animate-pulse text-xs text-violet-700">{busy}…</span>}
      </div>
      <p className="text-xs text-slate-500">Each line is a Solana transaction. Open the link to verify it yourself.</p>
      <ul className="mt-3 max-h-[70vh] space-y-2 overflow-y-auto text-sm">
        {logs.length === 0 && <li className="text-slate-400">No activity yet.</li>}
        {logs.map((l, i) => (
          <li
            key={i}
            className={`rounded-lg px-3 py-2 ${
              l.kind === "ok" ? "bg-emerald-50" : l.kind === "err" ? "bg-red-50 text-red-900" : "bg-slate-50"
            }`}
          >
            <span className="mr-2 font-mono text-[10px] text-slate-400">{l.time}</span>
            {l.msg}
            {l.sig && (
              <a
                href={explorerTx(l.sig)}
                target="_blank"
                rel="noreferrer"
                className="ml-1 whitespace-nowrap text-xs text-violet-700 underline"
              >
                tx ↗
              </a>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}
