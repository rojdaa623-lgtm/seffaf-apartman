"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

import {
  BN,
  Keypair,
  PublicKey,
  TOKEN_PROGRAM_ID,
  Transaction,
  connection,
  explainError,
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
  MONTHLY_DUES,
  MONTHLY_REIMBURSEMENT_LIMIT,
  SUPPLIER_CATEGORIES,
  SUPPLIER_TAX_IDS,
  VOTING_PERIOD,
  clearDemo,
  flatCount,
  loadDemo,
  setupDemo,
} from "@/lib/demo";
import Logo from "./Logo";
import WalletButton from "./WalletButton";
import { ConnectedWallet, demoWallet, rememberWallet, shortAddress } from "@/lib/wallets";
import { sendSponsored, voteRentRefund } from "@/lib/sponsor";
import { VaultTx, fetchVaultHistory } from "@/lib/history";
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

/** What the connected account is in this building. A number = the flat it owns. */
type Role = "manager" | "visitor" | number;

type View = "home" | "manager" | "resident";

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
  myVote: boolean | null; // null = has not voted (or the viewer has no flat)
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

const fmtDate = (sec: number) => new Date(sec * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

function roleLabel(role: Role | null): string | null {
  if (role === "manager") return "Manager";
  if (typeof role === "number") return `Flat ${role}`;
  return null;
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function Dashboard() {
  const pathname = usePathname();
  const router = useRouter();
  const view: View = pathname.startsWith("/demo/manager")
    ? "manager"
    : pathname.startsWith("/demo/resident")
      ? "resident"
      : "home";

  // The component only runs in the browser (ssr: false), so localStorage can be read up front.
  const [demo, setDemo] = useState<Demo | null>(() => loadDemo());
  const [state, setState] = useState<ChainState | null>(null);
  const [history, setHistory] = useState<VaultTx[] | null>(null);
  const [netError, setNetError] = useState<string | null>(null);
  const [notice, setNotice] = useState<LogEntry | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // The connected account: the visitor's own wallet (Phantom, …) or one of the demo accounts.
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const walletRef = useRef<ConnectedWallet | null>(null);
  const [pickerRequest, setPickerRequest] = useState(0);
  const [pickerHint, setPickerHint] = useState<string | null>(null);
  const onWalletChange = useCallback((w: ConnectedWallet | null) => {
    walletRef.current = w;
    setWallet(w);
    setPickerHint(null);
  }, []);
  const [receipts, setReceipts] = useState<Record<string, StoredReceipt>>(() => loadReceipts());
  // Receipt hashes already looked up on the server (Neon): not asked again on every refresh.
  const askedReceipts = useRef<Set<string>>(new Set());
  // Receipt files verified in this browser (hash -> result). Voters trust only these.
  const [verified, setVerified] = useState<Record<string, VerifiedReceipt>>({});
  const verifiedRef = useRef<Record<string, VerifiedReceipt>>({});
  const verifying = useRef<Set<string>>(new Set());

  const log = useCallback((msg: string, kind: LogEntry["kind"] = "info", sig?: string) => {
    const time = new Date().toLocaleTimeString("en-GB");
    setNotice({ time, msg, sig, kind });
  }, []);

  // Successful results disappear by themselves; errors stay until closed.
  useEffect(() => {
    if (!notice || notice.kind === "err") return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // The demo accounts held in this browser, offered in the Connect picker like wallets.
  const demoAccounts = useMemo(
    () => (demo ? [demoWallet(demo.manager, "Manager"), ...demo.residents.map((r, i) => demoWallet(r, `Flat ${i + 1}`))] : []),
    [demo],
  );

  // Role of the connected account, detected from the chain: the building's manager, a flat owner, or neither.
  const role: Role | null =
    !wallet || !state
      ? null
      : wallet.publicKey.equals(state.manager)
        ? "manager"
        : (state.flats.find((f) => f.owner.equals(wallet.publicKey))?.no ?? "visitor");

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

      const me = walletRef.current?.publicKey;
      const myFlat = me ? flats.find((f) => f.owner.equals(me))?.no : undefined;
      const voteAccs =
        myFlat && count ? await p.account.voteRecord.fetchMultiple(propPdas.map((pp) => pda.vote(pp, myFlat))) : [];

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

      // Completed transactions of the vault (only new ones are fetched).
      fetchVaultHistory(demo.vault)
        .then(setHistory)
        .catch(() => {});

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
        setNetError("This demo building was not found (the test network may have been reset). Reset the demo and set it up again.");
      } else {
        setNetError("Could not reach the network. Retrying…");
      }
    }
  }, [demo]);

  // Poll the chain regularly (first read immediately, and again when the account changes).
  const walletKey = wallet?.publicKey.toBase58() ?? "";
  useEffect(() => {
    if (!demo) return;
    const first = setTimeout(refresh, 0);
    const t = setInterval(refresh, 8000); // gentle on public test-network rate limits
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [demo, refresh, walletKey]);

  // Open the page that matches the connected account's role.
  useEffect(() => {
    if (role === "manager" && view !== "manager") router.replace("/demo/manager");
    else if (typeof role === "number" && view !== "resident") router.replace("/demo/resident");
    else if (!wallet && view !== "home") router.replace("/demo");
  }, [role, view, wallet, router]);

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

  // Action runner: busy state + notice + readable error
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

  /** Connects the given account (used by the guide's "Connect as …" buttons). */
  const connectAs = useCallback(
    (w: ConnectedWallet) => {
      rememberWallet(w.name);
      onWalletChange(w);
    },
    [onWalletChange],
  );

  const openPicker = useCallback((hint: string | null) => {
    setPickerHint(hint);
    setPickerRequest((n) => n + 1);
  }, []);

  // -------------------------------------------------------------------------
  // Actions. Every one is signed by the connected account; the sponsor pays the network fee.
  // -------------------------------------------------------------------------

  async function handleSetup(walletAddress?: PublicKey) {
    setBusy("Setting up demo");
    try {
      const d = await setupDemo((msg, sig) => log(msg, sig ? "ok" : "info", sig), walletAddress);
      setDemo(d);
      log("Demo ready. Connect as the Manager or a flat to continue.", "ok");
    } catch (e) {
      log(`Setup failed: ${explainError(e)}`, "err");
    } finally {
      setBusy(null);
    }
  }

  function handleReset() {
    if (!confirm("Reset the demo? The demo accounts stored in this browser will be deleted.")) return;
    clearDemo();
    clearReceipts();
    if (wallet?.demo) {
      rememberWallet(null);
      onWalletChange(null);
    }
    setDemo(null);
    setState(null);
    setHistory(null);
    setReceipts({});
    verifiedRef.current = {};
    setVerified({});
    setNotice(null);
  }

  async function vote(p: ProposalView, approve: boolean) {
    if (!demo || !wallet || typeof role !== "number") return;
    const w = wallet;
    const flatNo = role;
    await run(
      w.demo ? "Vote" : "Waiting for your wallet",
      async () => {
        const ix = await programFor(demo.manager)
          .methods.castVote(approve)
          .accountsPartial({
            voter: w.publicKey,
            apartment: demo.apartment,
            proposal: p.address,
            flat: pda.flat(demo.apartment, flatNo),
            voteRecord: pda.vote(p.address, flatNo),
          })
          .instruction();
        return sendSponsored([...(await voteRentRefund(w.publicKey)), ix], w);
      },
      `Flat ${flatNo} voted ${approve ? "YES" : "NO"} on proposal #${p.id}${w.demo ? "" : ", signed in your wallet"}.`,
    );
  }

  async function payDues() {
    if (!demo || !wallet || typeof role !== "number") return;
    const w = wallet;
    const flatNo = role;
    await run(
      w.demo ? "Paying dues" : "Waiting for your wallet",
      async () => {
        // Demo only: the test lira for this payment is created on the spot (the manager's demo
        // account is the token's issuer). In production the money comes from the resident's bank.
        const ata = getAssociatedTokenAddressSync(demo.mint, w.publicKey);
        const m = demo.manager.publicKey;
        const ix = await programFor(demo.manager)
          .methods.payDues(new BN(MONTHLY_DUES))
          .accountsPartial({
            payer: w.publicKey,
            apartment: demo.apartment,
            flat: pda.flat(demo.apartment, flatNo),
            mint: demo.mint,
            payerToken: ata,
            vault: demo.vault,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .instruction();
        return sendSponsored(
          [
            createAssociatedTokenAccountIdempotentInstruction(m, ata, w.publicKey, demo.mint),
            createMintToInstruction(demo.mint, ata, m, MONTHLY_DUES),
            ix,
          ],
          w,
          [demo.manager],
        );
      },
      `Flat ${flatNo} paid ${formatTry(MONTHLY_DUES)} into the vault.`,
    );
  }

  async function execute(p: ProposalView) {
    if (!demo || !wallet || role !== "manager" || !state) return;
    const w = wallet;
    await run(
      "Paying",
      async () => {
        const prog = programFor(demo.manager);
        if (p.kind.type === "payment") {
          const ata = getAssociatedTokenAddressSync(demo.mint, p.kind.recipient);
          const ix = await prog.methods
            .executeProposal()
            .accountsPartial({
              executor: w.publicKey,
              apartment: demo.apartment,
              proposal: p.address,
              vault: demo.vault,
              mint: demo.mint,
              recipientToken: ata,
              targetFlat: null,
              tokenProgram: TOKEN_PROGRAM_ID,
            })
            .instruction();
          return sendSponsored(
            [createAssociatedTokenAccountIdempotentInstruction(w.publicKey, ata, p.kind.recipient, demo.mint), ix],
            w,
          );
        }
        const ix = await prog.methods
          .executeProposal()
          .accountsPartial({
            executor: w.publicKey,
            apartment: demo.apartment,
            proposal: p.address,
            vault: null,
            mint: null,
            recipientToken: null,
            targetFlat: p.kind.type === "changeWallet" ? pda.flat(demo.apartment, p.kind.flatNo) : null,
            tokenProgram: null,
          })
          .instruction();
        return sendSponsored([ix], w);
      },
      p.kind.type === "payment"
        ? `Proposal #${p.id} paid: ${formatTry(p.kind.amount)} sent from the vault to the supplier.`
        : `Proposal #${p.id} executed.`,
    );
  }

  async function cancel(p: ProposalView) {
    if (!demo || !wallet || role !== "manager") return;
    const w = wallet;
    await run(
      "Withdraw",
      async () => {
        const ix = await programFor(demo.manager)
          .methods.cancelProposal()
          .accountsPartial({ caller: w.publicKey, apartment: demo.apartment, proposal: p.address })
          .instruction();
        return sendSponsored([ix], w);
      },
      `Proposal #${p.id} withdrawn.`,
    );
  }

  async function createPayment(args: {
    recipient: PublicKey;
    amountKurus: number;
    hash: Uint8Array;
    description: string;
    stored: { original: string; info?: ReceiptInfo };
  }) {
    if (!demo || !wallet || role !== "manager") return false;
    const w = wallet;
    // Store the receipt file first, so voters can fetch and verify it as soon as the proposal exists.
    await saveReceipt(toHex(args.hash), args.stored);
    const prog = programFor(demo.manager);
    const apt = await prog.account.apartment.fetch(demo.apartment);
    const id = Number(apt.proposalCount.toString());
    const ok = await run(
      "Adding the invoice",
      async () => {
        const ix = await prog.methods
          .createProposal(
            { payment: { recipient: args.recipient, amount: new BN(args.amountKurus) } },
            Array.from(args.hash),
            args.description,
          )
          .accountsPartial({
            proposer: w.publicKey,
            apartment: demo.apartment,
            proposal: pda.proposal(demo.apartment, id),
            vault: demo.vault,
            proposerFlat: null,
          })
          .instruction();
        return sendSponsored([ix], w);
      },
      `Invoice added as payment proposal #${id}: ${formatTry(args.amountKurus)}. The flats can now vote.`,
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
    const fakeNo = flatCount(demo) + 1;
    log(`The manager tries to add a fake flat ${fakeNo} to gain an extra vote…`, "info");
    try {
      await programFor(m)
        .methods.registerFlat(fakeNo, Keypair.generate().publicKey)
        .accountsPartial({
          manager: m.publicKey,
          apartment: demo.apartment,
          flat: pda.flat(demo.apartment, fakeNo),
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

  const ready = demo && state;

  return (
    // translate="no": browser auto-translation rewrites text nodes React manages and crashes the app.
    <div className="min-h-screen bg-slate-50 text-slate-900" translate="no">
      <Header
        demo={demo}
        view={view}
        onReset={handleReset}
        walletSlot={
          <WalletButton
            wallet={wallet}
            onChange={onWalletChange}
            demoAccounts={demoAccounts}
            roleLabel={roleLabel(role)}
            openRequest={pickerRequest}
            hint={pickerHint}
          />
        }
      />

      <main className="mx-auto max-w-5xl px-4 py-6 pb-24">
        <div className="min-w-0 space-y-6">
          {!demo && <SetupCard onSetup={handleSetup} busy={busy} connected={wallet && !wallet.demo ? wallet.publicKey : null} />}

          {demo && netError && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{netError}</div>
          )}

          {demo && !state && !netError && (
            <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-500">Loading the building…</p>
          )}

          {/* Nobody (or a stranger) connected: choose who you are. */}
          {ready && (!wallet || role === "visitor") && (
            <>
              <ConnectCard
                state={state}
                demo={demo}
                wallet={wallet}
                demoAccounts={demoAccounts}
                onConnect={connectAs}
                onOpenPicker={() => openPicker(null)}
              />
              <Overview state={state} />
              <TransactionsCard history={history} state={state} demo={demo} supplierName={supplierName} />
            </>
          )}

          {/* A page for a role the connected account doesn't have. */}
          {ready && wallet && role !== "visitor" && role !== null && view !== "home" &&
            ((view === "manager" && role !== "manager") || (view === "resident" && typeof role !== "number")) && (
              <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-500">Opening your page…</p>
            )}

          {ready && role === "manager" && view === "manager" && (
            <>
              <GuideCard state={state} role={role} demoAccounts={demoAccounts} onConnect={connectAs} />
              <Overview state={state} />
              <NewPaymentCard
                demo={demo}
                vault={state.vault}
                proposals={state.proposals}
                ettnFirstUse={ettnFirstUse}
                contentFirstUse={contentFirstUse}
                busy={busy}
                onCreate={createPayment}
              />
              <ProposalsList mode="manager" state={state} receipts={receipts} verified={verified} ettnFirstUse={ettnFirstUse} contentFirstUse={contentFirstUse} busy={busy} supplierName={supplierName} onVote={vote} onExecute={execute} onCancel={cancel} />
              <TransactionsCard history={history} state={state} demo={demo} supplierName={supplierName} />
              <AttackCard
                busy={busy}
                fakeFlatNo={flatCount(demo) + 1}
                onWithdraw={attackWithdraw}
                onFakeFlat={attackFakeFlat}
              />
            </>
          )}

          {ready && typeof role === "number" && view === "resident" && wallet && (
            <>
              <GuideCard state={state} role={role} demoAccounts={demoAccounts} onConnect={connectAs} />
              <ResidentCard
                flat={state.flats.find((f) => f.no === role)!}
                ownWallet={!wallet.demo}
                busy={busy}
                onPay={payDues}
              />
              <Overview state={state} />
              <ProposalsList mode="resident" state={state} receipts={receipts} verified={verified} ettnFirstUse={ettnFirstUse} contentFirstUse={contentFirstUse} busy={busy} supplierName={supplierName} onVote={vote} onExecute={execute} onCancel={cancel} />
              <TransactionsCard history={history} state={state} demo={demo} supplierName={supplierName} />
            </>
          )}
        </div>
      </main>
      <Notice notice={notice} busy={busy} onClose={() => setNotice(null)} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

function Header(props: { demo: Demo | null; view: View; onReset: () => void; walletSlot: React.ReactNode }) {
  const { demo, view, onReset, walletSlot } = props;
  const page = view === "manager" ? "Manager" : view === "resident" ? "Resident" : null;
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4 px-4 py-4">
        <Link href="/" className="flex items-center gap-3" title="Back to the overview">
          <Logo />
          <div>
            <h1 className="text-lg font-bold leading-tight">Şeffaf Apartman</h1>
            <p className="text-xs text-slate-500">Transparent apartment dues</p>
          </div>
        </Link>
        {page && (
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              view === "manager" ? "bg-violet-100 text-violet-800" : "bg-emerald-100 text-emerald-800"
            }`}
          >
            {page} page
          </span>
        )}
        <div className="ml-auto flex items-center gap-3">
          {demo && (
            <button onClick={onReset} className="text-xs text-slate-400 hover:text-red-600">
              Reset demo
            </button>
          )}
          {walletSlot}
        </div>
      </div>
    </header>
  );
}

function SetupCard({
  onSetup,
  busy,
  connected,
}: {
  onSetup: (wallet?: PublicKey) => void;
  busy: string | null;
  connected: PublicKey | null;
}) {
  const [address, setAddress] = useState("");
  let wallet: PublicKey | undefined;
  let addressError = "";
  if (address.trim()) {
    try {
      wallet = new PublicKey(address.trim());
    } catch {
      addressError = "That is not a valid Solana address.";
    }
  }
  const steps = [
    ["Accounts", "A manager and 5 residents get demo accounts."],
    ["Test lira", "Test money is created (tTRY stands in for Turkish lira; 1 tTRY = ₺1)."],
    ["Shared vault", "The building and its shared vault are created. No person holds the vault's key."],
    ["Flats + lock", "5 flats are registered and setup is locked, so no fake flats can be added later."],
    ["Dues", "Each flat pays 1,000 tTRY into the vault."],
  ];
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Live demo</p>
      <h2 className="mt-1 text-2xl font-bold">Set up a demo building</h2>
      <p className="mt-2 max-w-2xl text-slate-600">
        One click creates a 5-flat building on a public test network. No sign-up needed, only test money is used, and
        the app pays every network fee.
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
      <div className="mt-5 rounded-xl border border-slate-200 p-4">
        <label className="block text-sm font-medium text-slate-800" htmlFor="wallet-flat">
          Optional: register your own wallet as flat 6
        </label>
        <p className="mt-0.5 text-xs text-slate-500">
          The building then has 6 flats (4 approvals needed). Flat 6&apos;s votes and dues can only be signed in your
          wallet (e.g. Phantom set to Devnet); this app never holds its key, and your wallet pays no fees.
        </p>
        {connected && address.trim() !== connected.toBase58() && (
          <button
            onClick={() => setAddress(connected.toBase58())}
            className="mt-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            Use my connected wallet as flat 6
          </button>
        )}
        <input
          id="wallet-flat"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder={connected ? "Or paste another wallet address" : "Connect a wallet (top right) or paste its address"}
          spellCheck={false}
          className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
        />
        {addressError && <p className="mt-1 text-xs font-medium text-red-700">{addressError}</p>}
      </div>
      <button
        onClick={() => onSetup(wallet)}
        disabled={!!busy || !!addressError}
        className="mt-6 rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
      >
        {busy ? "Setting up… (about 30–60 s)" : "Set up demo building"}
      </button>
    </section>
  );
}

/** Shown when no account (or one without a role in the building) is connected. */
function ConnectCard(props: {
  state: ChainState;
  demo: Demo;
  wallet: ConnectedWallet | null;
  demoAccounts: ConnectedWallet[];
  onConnect: (w: ConnectedWallet) => void;
  onOpenPicker: () => void;
}) {
  const { state, demo, wallet, demoAccounts, onConnect, onOpenPicker } = props;
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      {wallet ? (
        <>
          <h2 className="text-lg font-bold">This wallet is not part of {state.name}</h2>
          <p className="mt-1 text-sm text-slate-600">
            <span className="font-mono">{shortAddress(wallet.publicKey)}</span> is neither the manager nor a flat
            owner, so it can only see the public totals below. Switch to an account with a role:
          </p>
        </>
      ) : (
        <>
          <h2 className="text-lg font-bold">Connect to continue</h2>
          <p className="mt-1 text-sm text-slate-600">
            The app checks the connected address on-chain and opens the matching page: the{" "}
            <b>Manager page</b> (add invoices, pay approved ones) or the <b>Resident page</b> (pay dues, approve or
            reject payments). Pick a demo account, or connect your own wallet.
          </p>
        </>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {demoAccounts.map((d) => (
          <button
            key={d.name}
            onClick={() => onConnect(d)}
            className={`rounded-xl px-4 py-2 text-sm font-semibold ${
              d.name === "Manager"
                ? "bg-violet-700 text-white hover:bg-violet-800"
                : "border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
            }`}
          >
            {d.name === "Manager" ? "Manager" : d.name}
          </button>
        ))}
        <button
          onClick={onOpenPicker}
          className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
        >
          {demo.walletFlat ? `Flat ${demo.walletFlat.flatNo}: connect your wallet` : "Connect your own wallet"}
        </button>
      </div>
    </section>
  );
}

/** A resident's own flat: what it has paid, and paying this month's dues. */
function ResidentCard(props: { flat: FlatView; ownWallet: boolean; busy: string | null; onPay: () => void }) {
  const { flat, ownWallet, busy, onPay } = props;
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Your flat</p>
        <h2 className="text-2xl font-bold">Flat {flat.no}</h2>
        <p className="mt-1 text-sm text-slate-600">
          Paid so far: <b className="tabular-nums text-slate-900">{formatTry(flat.totalPaid)}</b>
        </p>
        <p className="mt-1 text-xs text-slate-500">
          {ownWallet ? "You approve the payment in your wallet. " : ""}Network fees are paid by the app. Demo: the
          test lira for the payment is created on the spot; in production it comes from your bank account.
        </p>
      </div>
      <button
        onClick={onPay}
        disabled={!!busy}
        className="rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
      >
        Pay monthly dues ({formatTry(MONTHLY_DUES)})
      </button>
    </section>
  );
}

/** Tells the visitor what to do next, based on what is on-chain right now. */
function GuideCard(props: {
  state: ChainState;
  role: Role;
  demoAccounts: ConnectedWallet[];
  onConnect: (w: ConnectedWallet) => void;
}) {
  const { state, role, demoAccounts, onConnect } = props;
  const active = state.proposals.find((p) => p.status === "active" && p.kind.type === "payment");
  const executed = state.proposals.some((p) => p.status === "executed");
  const manager = demoAccounts.find((d) => d.name === "Manager");
  const flats = demoAccounts.filter((d) => d.name !== "Manager");

  const connectButton = (w: ConnectedWallet | undefined, label: string) =>
    w ? <GuideButton onClick={() => onConnect(w)}>{label}</GuideButton> : null;

  let step = 1;
  let title = "Manager: add an invoice";
  let body: React.ReactNode = (
    <>
      Click <b>Use a sample receipt</b> (or upload your own photo), check the amount and add it. It becomes a payment
      proposal, and the receipt&apos;s fingerprint is recorded with it.
    </>
  );
  let action: React.ReactNode = role !== "manager" ? connectButton(manager, "Connect as Manager") : null;

  if (active) {
    const passed = active.yes >= state.threshold;
    if (!passed) {
      const need = state.threshold - active.yes;
      step = 2;
      title = `Residents: ${need} more approval${need === 1 ? "" : "s"} needed`;
      body = (
        <>
          Money leaves the vault only when <b>{state.threshold} of {state.totalFlats}</b> flats approve. Connect as a
          flat, review the receipt and press <b>Approve</b>, then switch to the next flat.
        </>
      );
      const next = typeof role === "number" ? flats[role % flats.length] : flats[0];
      action = connectButton(next, `Connect as ${next?.name ?? "a flat"}`);
    } else {
      step = 3;
      title = "Majority reached: the manager pays";
      body = (
        <>
          On the Manager page, press <b>Pay now</b>. The program checks the votes again and sends the money directly
          to the supplier, never to the manager.
        </>
      );
      action = role !== "manager" ? connectButton(manager, "Connect as Manager") : null;
    }
  } else if (executed) {
    step = 4;
    title = "Done. Check the transactions, or try to cheat";
    body = (
      <>
        Every payment is listed under <b>Completed transactions</b> with its date and amount. On the Manager page, the
        test buttons at the bottom try to cheat: the rules reject them.
      </>
    );
    action = role !== "manager" ? connectButton(manager, "Connect as Manager") : null;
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

/** Completed transactions of the vault, read from the chain: date, what it was, and the amount. */
function TransactionsCard(props: {
  history: VaultTx[] | null;
  state: ChainState;
  demo: Demo;
  supplierName: (pk: PublicKey) => string;
}) {
  const { history, state, demo, supplierName } = props;
  const flatByPda = new Map(state.flats.map((f) => [pda.flat(demo.apartment, f.no).toBase58(), f.no]));
  const proposalByPda = new Map(state.proposals.map((p) => [p.address.toBase58(), p]));
  const rows = (history ?? []).map((t) => {
    const flatNo = t.accounts.map((a) => flatByPda.get(a)).find((n) => n !== undefined);
    const proposal = t.accounts.map((a) => proposalByPda.get(a)).find((p) => p !== undefined);
    const what =
      t.delta > 0
        ? flatNo !== undefined
          ? `Dues from flat ${flatNo}`
          : "Money in"
        : proposal && proposal.kind.type === "payment"
          ? `Payment #${proposal.id} to ${supplierName(proposal.kind.recipient)}`
          : "Payment";
    return { t, what, detail: t.delta < 0 ? proposal?.description : undefined };
  });
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold">Completed transactions</h2>
      <p className="text-sm text-slate-500">Every payment into and out of the shared vault, read directly from the chain.</p>
      {history === null && <p className="mt-3 text-sm text-slate-500">Loading…</p>}
      {history && rows.length === 0 && <p className="mt-3 text-sm text-slate-500">No transactions yet.</p>}
      {rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4 font-semibold">Date</th>
                <th className="py-2 pr-4 font-semibold">Transaction</th>
                <th className="py-2 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ t, what, detail }) => (
                <tr key={t.signature}>
                  <td className="whitespace-nowrap py-2 pr-4 text-slate-600">{t.time ? fmtDate(t.time) : "-"}</td>
                  <td className="py-2 pr-4">
                    <span className="font-medium">{what}</span>
                    {detail && <span className="block text-xs text-slate-500">{detail}</span>}
                  </td>
                  <td
                    className={`whitespace-nowrap py-2 text-right font-semibold tabular-nums ${
                      t.delta > 0 ? "text-emerald-700" : "text-slate-900"
                    }`}
                  >
                    <a href={explorerTx(t.signature)} target="_blank" rel="noreferrer" title="Check it on the block explorer">
                      {t.delta > 0 ? "+" : "−"}
                      {formatTry(Math.abs(t.delta))}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Overview({ state }: { state: ChainState }) {
  const paid = state.flats.reduce((s, f) => s + f.totalPaid, 0);
  const spent = state.proposals
    .filter((p) => p.status === "executed" && p.kind.type === "payment")
    .reduce((s, p) => s + (p.kind.type === "payment" ? p.kind.amount : 0), 0);
  return (
    <section className="grid gap-4 md:grid-cols-3">
      <div className="rounded-2xl bg-emerald-800 p-6 text-white shadow-sm md:col-span-1">
        <p className="text-sm text-emerald-100">Shared vault · {state.name}</p>
        <p className="mt-2 text-3xl font-bold tabular-nums">{formatTry(state.vault)}</p>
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
          <h2 className="text-lg font-bold">Add an invoice</h2>
          <p className="text-sm text-slate-500">
            Attach the receipt. Its fingerprint (SHA-256) is recorded with the proposal, so it can&apos;t be swapped
            later.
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
                  {s.name} · VKN {SUPPLIER_TAX_IDS[s.name] ?? "none"}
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
            Add invoice and open the vote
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

/** Everything the UI derives about one proposal: decision state and receipt checks. */
type Analysis = {
  p: ProposalView;
  passed: boolean;
  /** Enough "no" votes that the threshold can no longer be reached. */
  rejected: boolean;
  expired: boolean;
  notVoted: number;
  completed: boolean;
  toManager: boolean;
  payeeName: string;
  ver?: VerifiedReceipt;
  proposalChecks: Check[] | null;
  unverified: boolean;
  blockApprove: boolean;
  warnings: React.ReactNode[];
  aiWarnings: string[];
};

function ProposalsList(props: {
  state: ChainState;
  /** Manager: pays approved proposals and withdraws its own. Resident: votes. */
  mode: "manager" | "resident";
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
    mode,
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
  const [openDetail, setOpenDetail] = useState<number | null>(null);

  function analyze(p: ProposalView): Analysis {
    const stored = receipts[p.receiptHash];
    const passed = p.yes >= state.threshold;
    // With this many "no" votes the remaining flats can't reach the threshold any more.
    const rejected = !passed && p.no > state.totalFlats - state.threshold;
    const expired = now > p.deadline;
    const notVoted = state.totalFlats - p.yes - p.no;
    const completed = p.status !== "active" || rejected || (expired && !passed);
    const toManager = p.kind.type === "payment" && p.kind.recipient.equals(state.manager);
    const duplicateOf =
      p.kind.type === "payment"
        ? state.proposals.find((q) => q.kind.type === "payment" && q.id < p.id && q.receiptHash === p.receiptHash)
        : undefined;
    // e-invoice QR checks, run here on the receipt file this browser verified.
    const ver = verified[p.receiptHash];
    const einv = ver?.status === "verified" ? ver.einv : null;
    const firstUse = einv ? ettnFirstUse[einv.ettn] : undefined;
    const ettnDuplicateOf = firstUse !== undefined && firstUse < p.id ? firstUse : undefined;
    const payeeName = p.kind.type === "payment" ? supplierName(p.kind.recipient) : "";
    const payeeTaxId = p.kind.type === "payment" && !toManager ? (SUPPLIER_TAX_IDS[payeeName] ?? null) : undefined;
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
    const reimbursedBefore =
      toManager && p.kind.type === "payment"
        ? reimbursedInMonth(state.proposals, state.manager, monthOf(p.deadline), p.id)
        : 0;
    const overMonthlyLimit =
      toManager && p.kind.type === "payment" && reimbursedBefore + p.kind.amount > MONTHLY_REIMBURSEMENT_LIMIT;
    const reimbursementWithoutQr = toManager && ver?.status === "verified" && !einv;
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

    const warnings: React.ReactNode[] = [];
    if (toManager)
      warnings.push(<>Expense reimbursement: the money will go to the manager&apos;s wallet, not to a supplier.</>);
    if (overMonthlyLimit)
      warnings.push(
        <>
          Over the monthly reimbursement limit: {formatTry(reimbursedBefore)} already requested this month, max{" "}
          {formatTry(MONTHLY_REIMBURSEMENT_LIMIT)}. Approving is blocked.
        </>,
      );
    if (reimbursementWithoutQr) warnings.push(<>A reimbursement needs an e-invoice with a QR code. Approving is blocked.</>);
    if (contentDuplicateOf !== undefined && !duplicateOf)
      warnings.push(
        <>
          Same receipt as proposal #{contentDuplicateOf}: receipt number, date and total match. Approving is blocked.
        </>,
      );
    if (!duplicateOf && contentDuplicateOf === undefined && ettnDuplicateOf === undefined && sameAmountAs)
      warnings.push(
        <>
          Possible duplicate of proposal #{sameAmountAs.id}: same amount, same recipient. Compare the two receipts
          before approving.
        </>,
      );
    if (duplicateOf)
      warnings.push(
        <>Duplicate receipt: the same receipt was already used in proposal #{duplicateOf.id}. Approving is blocked.</>,
      );

    return {
      p,
      passed,
      rejected,
      expired,
      notVoted,
      completed,
      toManager,
      payeeName,
      ver,
      proposalChecks,
      unverified,
      blockApprove,
      warnings,
      aiWarnings: stored?.info?.warnings ?? [],
    };
  }

  const all = state.proposals.map(analyze);
  const open = all.filter((a) => !a.completed);
  const done = all.filter((a) => a.completed);

  const title = (p: ProposalView) =>
    p.kind.type === "payment" ? (
      <>
        {formatTry(p.kind.amount)} → {supplierName(p.kind.recipient)}
      </>
    ) : p.kind.type === "changeWallet" ? (
      <>Change the account of flat {p.kind.flatNo}</>
    ) : (
      <>Change the manager</>
    );

  return (
    <>
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold">Open for voting</h2>
        {open.length === 0 && (
          <p className="mt-2 text-sm text-slate-500">
            {mode === "manager"
              ? "Nothing open. Add an invoice above to start a vote."
              : "Nothing to vote on right now. New invoices from the manager appear here."}
          </p>
        )}
        <div className="mt-4 space-y-4">
          {open.map((a) => {
            const { p } = a;
            const isMine = mode === "manager" && p.proposer.equals(state.manager);
            return (
              <article key={p.address.toBase58()} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start gap-4">
                  <ReceiptThumb ver={a.ver} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-400">#{p.id}</span>
                      <StatusBadge a={a} />
                      {a.unverified && <UnverifiedTag />}
                    </div>
                    <h3 className="mt-1 font-semibold">{title(p)}</h3>
                    <p className="text-sm text-slate-600">{p.description}</p>
                    {a.warnings.map((w, i) => (
                      <Warn key={i}>{w}</Warn>
                    ))}
                    {a.aiWarnings.map((w, i) => (
                      <p key={i} className="mt-1 text-xs text-amber-800">
                        ⚠ AI warning: {w}
                      </p>
                    ))}
                    {p.kind.type === "payment" && <ReceiptVerification ver={a.ver} hash={p.receiptHash} active />}
                    {p.kind.type === "payment" && a.ver?.status === "verified" && (
                      <EInvoiceBadge checks={a.proposalChecks} />
                    )}
                  </div>

                  <div className="w-full sm:w-60">
                    <VoteBar yes={p.yes} no={p.no} total={state.totalFlats} threshold={state.threshold} />
                    <VoteTotals a={a} threshold={state.threshold} />
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {a.passed ? (
                        <span className="text-sm font-semibold text-emerald-800">Voting complete: Approved</span>
                      ) : (
                        <>
                          {mode === "resident" && p.myVote === null && (
                            <>
                              <button
                                onClick={() => onVote(p, true)}
                                disabled={!!busy || a.blockApprove}
                                title={a.blockApprove ? "Blocked by a receipt check" : undefined}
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
                          {mode === "resident" && p.myVote !== null && (
                            <span className="text-sm text-slate-600">You have voted.</span>
                          )}
                          {mode === "manager" && (
                            <span className="text-xs text-slate-500">Waiting for the flats&apos; votes. Managers don&apos;t vote.</span>
                          )}
                        </>
                      )}
                      {mode === "resident" && a.passed && (
                        <span className="w-full text-xs text-slate-500">The manager can now pay it.</span>
                      )}
                      {mode === "manager" && a.passed && (
                        <button
                          onClick={() => onExecute(p)}
                          disabled={!!busy}
                          className="rounded-lg bg-violet-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-40"
                        >
                          {p.kind.type === "payment" ? "Pay now" : "Execute"}
                        </button>
                      )}
                      {isMine && (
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

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold">Closed proposals</h2>
        {done.length === 0 && <p className="mt-2 text-sm text-slate-500">No closed proposals yet.</p>}
        <ul className="mt-3 divide-y divide-slate-100">
          {done.map((a) => {
            const { p } = a;
            const isOpen = openDetail === p.id;
            return (
              <li key={p.address.toBase58()} className="py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs font-semibold text-slate-400">#{p.id}</span>
                  <StatusBadge a={a} />
                  {a.unverified && <UnverifiedTag />}
                  <span className="min-w-0 flex-1 truncate font-medium">{title(p)}</span>
                  <span className="text-xs text-slate-500">
                    {p.yes} Yes · {p.no} No · {a.notVoted} not voted
                  </span>
                  <button
                    onClick={() => setOpenDetail(isOpen ? null : p.id)}
                    aria-expanded={isOpen}
                    aria-label={`Details of proposal #${p.id}`}
                    className={`grid h-7 w-7 place-items-center rounded-full border text-sm font-semibold italic ${
                      isOpen ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-300 text-slate-600 hover:border-emerald-700"
                    }`}
                  >
                    i
                  </button>
                </div>
                {isOpen && <ProposalDetail a={a} totalFlats={state.totalFlats} />}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

/** Details of a completed proposal. Shows vote totals only, never who voted how. */
function ProposalDetail({ a, totalFlats }: { a: Analysis; totalFlats: number }) {
  const { p } = a;
  const fmt = (sec: number) =>
    new Date(sec * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  const opened = p.deadline - VOTING_PERIOD;
  const outcome =
    p.status === "executed"
      ? p.kind.type === "payment"
        ? "Approved and paid"
        : "Approved and executed"
      : p.status === "cancelled"
        ? "Withdrawn / closed"
        : a.rejected
          ? "Rejected by the flats"
          : "Voting period ended without a majority";
  return (
    <div className="mt-3 grid gap-4 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-[1fr_auto]">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
        <dt className="text-slate-500">Outcome</dt>
        <dd className="font-medium">{outcome}</dd>
        <dt className="text-slate-500">Votes</dt>
        <dd>
          {p.yes} Yes · {p.no} No · {a.notVoted} not voted (of {totalFlats} flats)
        </dd>
        <dt className="text-slate-500">Opened</dt>
        <dd>{fmt(opened)}</dd>
        <dt className="text-slate-500">Voting deadline</dt>
        <dd>{fmt(p.deadline)}</dd>
        {p.kind.type === "payment" && (
          <>
            <dt className="text-slate-500">Amount</dt>
            <dd className="font-medium">{formatTry(p.kind.amount)}</dd>
            <dt className="text-slate-500">Paid to</dt>
            <dd>{a.payeeName}</dd>
          </>
        )}
        <dt className="text-slate-500">Description</dt>
        <dd>{p.description || "-"}</dd>
        {p.kind.type === "payment" && (
          <>
            <dt className="text-slate-500">Receipt</dt>
            <dd>
              <ReceiptVerification ver={a.ver} hash={p.receiptHash} active={false} />
              {a.ver?.status === "verified" && <EInvoiceBadge checks={a.proposalChecks} />}
            </dd>
          </>
        )}
      </dl>
      {a.ver?.status === "verified" && a.ver.url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={a.ver.url} alt="Receipt" className="h-56 w-auto rounded-lg border border-slate-200 bg-white object-contain" />
      )}
    </div>
  );
}

function ReceiptThumb({ ver }: { ver?: VerifiedReceipt }) {
  if (ver?.status !== "verified" || !ver.url) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={ver.url} alt="Receipt" className="h-28 w-20 rounded-lg border border-slate-200 object-cover" />;
}

/** Vote counts only; who voted how is never shown. */
function VoteTotals({ a, threshold }: { a: Analysis; threshold: number }) {
  return (
    <p className="mt-1 text-xs text-slate-500">
      {a.p.yes} Yes · {a.p.no} No · {a.notVoted} not voted · {threshold} needed
    </p>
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
  const blocking = blockingFailures(checks).length > 0;
  const dataBroken = checks.some((c) => c.status === "fail" && !c.blocking);
  const box =
    overall === "ok"
      ? "border-emerald-200 bg-emerald-50"
      : overall === "warn"
        ? "border-amber-200 bg-amber-50"
        : "border-red-200 bg-red-50";
  const headline =
    overall === "ok"
      ? "✓ e-Invoice QR verified"
      : overall === "warn"
        ? "⚠ e-Invoice QR read, with warnings"
        : blocking && dataBroken
          ? "✗ Can't be used for this payment, and the invoice data looks fake or altered"
          : blocking
            ? "✗ This invoice can't be used for this payment"
            : "✗ The invoice data looks fake or altered";
  return (
    <div className={`rounded-xl border p-3 text-sm ${box}`}>
      <p className="font-semibold text-slate-900">{headline}</p>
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
    return <p className="mt-1 text-xs text-slate-500">Verifying the receipt file against its recorded fingerprint… {fingerprint}</p>;
  if (ver.status === "verified")
    return (
      <p className="mt-1 text-xs font-medium text-emerald-700">
        ✓ Receipt file matches its recorded fingerprint{" "}
        <a href={ver.url} download={`receipt-${hash.slice(0, 12)}.jpg`} className="font-normal underline decoration-dotted">
          download it
        </a>{" "}
        {fingerprint}
      </p>
    );
  if (ver.status === "mismatch")
    return (
      <Warn>
        The stored receipt file does NOT match its recorded fingerprint. It may have been swapped: approving is
        blocked here.
      </Warn>
    );
  return (
    <p className="mt-1 text-xs font-medium text-amber-800">
      ⚠ The receipt file isn&apos;t available, so it can&apos;t be verified.{active ? " Ask for it before approving." : ""}{" "}
      {fingerprint}
    </p>
  );
}

function StatusBadge({ a }: { a: Analysis }) {
  const map = {
    executed: ["Paid / executed", "bg-emerald-100 text-emerald-800"],
    cancelled: ["Withdrawn", "bg-slate-200 text-slate-600"],
    passed: ["Approved, ready to pay", "bg-violet-100 text-violet-800"],
    rejected: ["Rejected", "bg-red-100 text-red-800"],
    expired: ["Voting ended", "bg-slate-200 text-slate-600"],
    active: ["Voting", "bg-amber-100 text-amber-800"],
  } as const;
  const key =
    a.p.status === "executed"
      ? "executed"
      : a.p.status === "cancelled"
        ? "cancelled"
        : a.passed
          ? "passed"
          : a.rejected
            ? "rejected"
            : a.expired
              ? "expired"
              : "active";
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

// --- Attack attempts ---

function AttackCard({
  busy,
  fakeFlatNo,
  onWithdraw,
  onFakeFlat,
}: {
  busy: string | null;
  fakeFlatNo: number;
  onWithdraw: () => void;
  onFakeFlat: () => void;
}) {
  return (
    <section className="rounded-2xl border border-red-200 bg-red-50 p-6">
      <h2 className="text-lg font-bold text-red-900">Dishonest manager test</h2>
      <p className="text-sm text-red-800">
        Try to cheat the system with the manager&apos;s own access. The rules must reject both; the result appears at
        the bottom of the screen.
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
          Add a fake flat {fakeFlatNo}
        </button>
      </div>
    </section>
  );
}

// --- Status notice (replaces the activity log) ---

/** Latest result of an action, shown briefly at the bottom of the screen. */
function Notice({ notice, busy, onClose }: { notice: LogEntry | null; busy: string | null; onClose: () => void }) {
  if (!notice && !busy) return null;
  const cls = busy
    ? "border-violet-200 bg-white text-violet-900"
    : notice?.kind === "err"
      ? "border-red-200 bg-red-50 text-red-900"
      : notice?.kind === "ok"
        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
        : "border-slate-200 bg-white text-slate-800";
  return (
    <div className="fixed inset-x-0 bottom-4 z-20 flex justify-center px-4" role="status" aria-live="polite">
      <div className={`flex max-w-2xl items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg ${cls}`}>
        {busy && <span className="mt-1 h-2 w-2 shrink-0 animate-pulse rounded-full bg-violet-600" />}
        <span className="min-w-0 flex-1">{busy && !notice ? `${busy}…` : notice?.msg}</span>
        {!busy && (
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700" aria-label="Dismiss">
            ×
          </button>
        )}
      </div>
    </div>
  );
}
