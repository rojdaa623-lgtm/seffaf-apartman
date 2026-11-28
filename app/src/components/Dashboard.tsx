"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
  unpackAccount,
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
  explorerAddress,
  PROGRAM_ID,
  short,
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
import { Badge, Button, Card, CardHeader, EmptyState, Icon, IconName, IconTile, Skeleton, StatTile } from "./ui";
import WalletButton from "./WalletButton";
import { ConnectedWallet, demoWallet, rememberWallet, shortAddress } from "@/lib/wallets";
import { proposalRentRefund, sendSponsored, voteRentRefund } from "@/lib/sponsor";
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

// On-chain account shapes, as decoded by the program's coder.
type Prog = ReturnType<typeof programFor>;
type ApartmentAccount = Awaited<ReturnType<Prog["account"]["apartment"]["fetch"]>>;
type FlatAccount = Awaited<ReturnType<Prog["account"]["flat"]["fetch"]>>;
type ProposalAccount = Awaited<ReturnType<Prog["account"]["proposal"]["fetch"]>>;
type VoteAccount = Awaited<ReturnType<Prog["account"]["voteRecord"]["fetch"]>>;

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
  const [historyError, setHistoryError] = useState(false);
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

  // Read the current state from the chain in two requests (the public test network rate-limits
  // bursts): 1) apartment + vault + every flat, 2) every proposal + this flat's vote records.
  const polls = useRef(0);
  const failures = useRef(0);
  const refresh = useCallback(async () => {
    if (!demo) return;
    try {
      const p = programFor(demo.manager);
      const decode = <T,>(name: "apartment" | "flat" | "proposal" | "voteRecord", data: Buffer): T =>
        p.coder.accounts.decode<T>(name, data);
      const flatPdas = Array.from({ length: flatCount(demo) }, (_, i) => pda.flat(demo.apartment, i + 1));
      const [aptInfo, vaultInfo, ...flatInfos] = await connection.getMultipleAccountsInfo([
        demo.apartment,
        demo.vault,
        ...flatPdas,
      ]);
      if (!aptInfo || !vaultInfo) throw new Error("Account does not exist");
      const apt = decode<ApartmentAccount>("apartment", aptInfo.data);
      const vaultBalance = Number(unpackAccount(demo.vault, vaultInfo).amount);
      const flats: FlatView[] = flatInfos
        .map((info, i) => {
          if (!info) return null;
          const f = decode<FlatAccount>("flat", info.data);
          return { no: i + 1, owner: f.owner, totalPaid: Number(f.totalPaid.toString()) };
        })
        .filter((x): x is FlatView => x !== null);

      const count = Number(apt.proposalCount.toString());
      const propPdas = Array.from({ length: count }, (_, i) => pda.proposal(demo.apartment, i));
      const me = walletRef.current?.publicKey;
      const myFlat = me ? flats.find((f) => f.owner.equals(me))?.no : undefined;
      const votePdas = myFlat ? propPdas.map((pp) => pda.vote(pp, myFlat)) : [];
      const second = count ? await connection.getMultipleAccountsInfo([...propPdas, ...votePdas]) : [];
      const propInfos = second.slice(0, count);
      const voteInfos = second.slice(count);

      const proposals: ProposalView[] = propInfos
        .map((info, i) => {
          if (!info) return null;
          const acc = decode<ProposalAccount>("proposal", info.data);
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
          const voteInfo = voteInfos[i];
          const vote = voteInfo ? decode<VoteAccount>("voteRecord", voteInfo.data) : null;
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
        vault: vaultBalance,
        flats,
        proposals,
        fetchedAt: Date.now() / 1000,
      });
      failures.current = 0;
      setNetError(null);

      // Completed transactions of the vault: on the first read and then every 4th one (~40 s).
      if (polls.current++ % 4 === 0) {
        const showHistory = (h: VaultTx[]) => {
          setHistory(h);
          setHistoryError(false);
        };
        fetchVaultHistory(demo.vault, showHistory)
          .then(showHistory)
          .catch((e) => {
            console.warn("Vault history:", e);
            setHistoryError(true); // the next round retries
          });
      }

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
        // A single refused request (HTTP 429 from the public test network) is normal: keep showing
        // the last data and only mention it when several reads in a row fail.
        console.warn("Chain read:", e);
        if (++failures.current >= 3) {
          setNetError("The public test network is busy. Showing the latest data; retrying…");
        }
      }
    }
  }, [demo]);

  // Poll the chain regularly (first read immediately, and again when the account changes).
  // Paused while the tab is hidden, to stay within the public test network's rate limits.
  const walletKey = wallet?.publicKey.toBase58() ?? "";
  useEffect(() => {
    if (!demo) return;
    const tick = () => {
      if (!document.hidden) refresh();
    };
    const first = setTimeout(refresh, 0);
    const t = setInterval(tick, 10000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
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

  /**
   * A flat owner proposes a new wallet for their flat. The program records it as a ChangeWallet
   * proposal; it takes effect on-chain only after a majority of flats approves and it is executed,
   * so a stolen key can't quietly take a flat over.
   */
  async function proposeWalletChange(newOwner: PublicKey) {
    if (!demo || !wallet || typeof role !== "number" || !state) return false;
    const w = wallet;
    const flatNo = role;
    const id = state.proposals.reduce((m, p) => Math.max(m, p.id + 1), 0);
    return run(
      w.demo ? "Proposing the wallet change" : "Waiting for your wallet",
      async () => {
        const prog = programFor(demo.manager);
        // Re-read the counter: the proposal address depends on it.
        const apt = await prog.account.apartment.fetch(demo.apartment);
        const next = Math.max(id, Number(apt.proposalCount.toString()));
        const ix = await prog.methods
          .createProposal(
            { changeWallet: { flatNo, newOwner } },
            Array.from(new Uint8Array(32)),
            `Flat ${flatNo}: register wallet ${short(newOwner)}`,
          )
          .accountsPartial({
            proposer: w.publicKey,
            apartment: demo.apartment,
            proposal: pda.proposal(demo.apartment, next),
            vault: demo.vault,
            proposerFlat: pda.flat(demo.apartment, flatNo),
          })
          .instruction();
        return sendSponsored([...(await proposalRentRefund(w.publicKey)), ix], w);
      },
      `Wallet change for flat ${flatNo} proposed. It takes effect once ${state.threshold} of ${state.totalFlats} flats approve and the manager executes it.`,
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
  const proposalsList = (mode: "manager" | "resident") =>
    state && (
      <ProposalsList
        mode={mode}
        state={state}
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
    );
  const transactions = (title?: string) =>
    demo &&
    state && (
      <TransactionsCard
        history={history}
        historyError={historyError}
        state={state}
        demo={demo}
        supplierName={supplierName}
        title={title}
      />
    );

  return (
    // translate="no": browser auto-translation rewrites text nodes React manages and crashes the app.
    <div className="min-h-screen bg-[#f6f7f9] text-slate-900" translate="no" lang="en">
      <Header
        buildingName={state?.name ?? null}
        view={view}
        onReset={demo ? handleReset : null}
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

      <main className="mx-auto max-w-6xl px-4 pb-28 pt-8 sm:px-6">
        <div className="min-w-0 space-y-6">
          {!demo && <SetupCard onSetup={handleSetup} busy={busy} connected={wallet && !wallet.demo ? wallet.publicKey : null} />}

          {demo && netError && (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <Icon name="alert" className="mt-0.5 h-5 w-5 shrink-0" />
              <span>{netError}</span>
            </div>
          )}

          {demo && !state && !netError && <LoadingDashboard />}

          {/* Nobody (or a stranger) connected: choose who you are. */}
          {ready && (!wallet || role === "visitor") && (
            <>
              <PageTitle
                eyebrow={state.name}
                title={wallet ? "This wallet has no role here" : "Who are you?"}
                subtitle="Connect as the manager or a resident. The app reads the building on-chain and opens your page."
              />
              <ConnectCard
                state={state}
                demo={demo}
                wallet={wallet}
                demoAccounts={demoAccounts}
                onConnect={connectAs}
                onOpenPicker={() => openPicker(null)}
              />
              <Kpis state={state} />
              <VaultFlatsCard state={state} demo={demo} me={wallet?.publicKey ?? null} />
              {transactions()}
            </>
          )}

          {/* A page for a role the connected account doesn't have: the redirect is on its way. */}
          {ready &&
            wallet &&
            role !== "visitor" &&
            role !== null &&
            view !== "home" &&
            ((view === "manager" && role !== "manager") || (view === "resident" && typeof role !== "number")) && (
              <LoadingDashboard />
            )}

          {ready && role === "manager" && view === "manager" && (
            <>
              <PageTitle
                eyebrow={`${state.name} · Manager`}
                title="Building dashboard"
                subtitle="Add invoices for the flats to approve, and pay the ones they approve."
                action={
                  <Button
                    icon="receipt"
                    onClick={() => document.getElementById("add-invoice")?.scrollIntoView({ behavior: "smooth" })}
                  >
                    Add invoice
                  </Button>
                }
              />
              <GuideCard state={state} role={role} demoAccounts={demoAccounts} onConnect={connectAs} />
              <Kpis state={state} />
              <VaultFlatsCard state={state} demo={demo} me={wallet?.publicKey ?? null} />
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
                <div className="min-w-0 space-y-6">
                  {proposalsList("manager")}
                  <NewPaymentCard
                    demo={demo}
                    vault={state.vault}
                    proposals={state.proposals}
                    ettnFirstUse={ettnFirstUse}
                    contentFirstUse={contentFirstUse}
                    busy={busy}
                    onCreate={createPayment}
                  />
                </div>
                <div className="min-w-0 space-y-6">
                  {transactions()}
                  <AttackCard
                    busy={busy}
                    fakeFlatNo={flatCount(demo) + 1}
                    onWithdraw={attackWithdraw}
                    onFakeFlat={attackFakeFlat}
                  />
                </div>
              </div>
            </>
          )}

          {ready && typeof role === "number" && view === "resident" && wallet && (
            <>
              <PageTitle
                eyebrow={`${state.name} · Resident`}
                title={`Flat ${role}`}
                subtitle="Pay your dues and approve or reject the building's payments."
                action={
                  <Button icon="wallet" onClick={payDues} disabled={!!busy}>
                    Pay dues
                  </Button>
                }
              />
              <GuideCard state={state} role={role} demoAccounts={demoAccounts} onConnect={connectAs} />
              <Kpis state={state} />
              <VaultFlatsCard state={state} demo={demo} me={wallet?.publicKey ?? null} />
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
                <div className="min-w-0 space-y-6">{proposalsList("resident")}</div>
                <div className="min-w-0 space-y-6">
                  <ResidentCard
                    flat={state.flats.find((f) => f.no === role)!}
                    ownWallet={!wallet.demo}
                    busy={busy}
                    onPay={payDues}
                  />
                  <ChangeWalletCard state={state} flatNo={role} busy={busy} onPropose={proposeWalletChange} />
                  {transactions()}
                </div>
              </div>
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

function Header(props: {
  buildingName: string | null;
  view: View;
  onReset: (() => void) | null;
  walletSlot: React.ReactNode;
}) {
  const { buildingName, view, onReset, walletSlot } = props;
  return (
    <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5" title="Back to the overview">
          <Logo size={32} />
          <span className="hidden text-[15px] font-semibold tracking-tight sm:block">Şeffaf Apartman</span>
        </Link>
        {buildingName && (
          <>
            <span className="hidden h-6 w-px bg-slate-200 md:block" />
            <span className="hidden items-center gap-2 text-sm text-slate-600 md:flex">
              <Icon name="home" className="h-4 w-4 text-slate-400" />
              {buildingName}
              <Badge tone="violet">Devnet</Badge>
            </span>
          </>
        )}
        {view !== "home" && (
          <Badge tone={view === "manager" ? "violet" : "emerald"} dot>
            {view === "manager" ? "Manager page" : "Resident page"}
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          {onReset && (
            <button
              onClick={onReset}
              title="Reset the demo"
              className="hidden h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-red-600 sm:flex"
            >
              <Icon name="reset" className="h-4 w-4" />
              Reset demo
            </button>
          )}
          {walletSlot}
        </div>
      </div>
    </header>
  );
}

function PageTitle(props: { eyebrow: string; title: string; subtitle: string; action?: React.ReactNode }) {
  const { eyebrow, title, subtitle, action } = props;
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-emerald-700">{eyebrow}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 sm:text-[28px]">{title}</h1>
        <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

function LoadingDashboard() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading the building">
      <div className="space-y-2">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-7 w-64" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[116px] rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-2xl" />
    </div>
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
  const steps: [IconName, string, string][] = [
    ["users", "Accounts", "A manager and 5 residents get demo accounts."],
    ["sparkles", "Test lira", "tTRY stands in for Turkish lira (1 tTRY = ₺1)."],
    ["vault", "Shared vault", "Owned by the program. No person holds its key."],
    ["lock", "Flats + lock", "Flats registered, setup locked: no fake flats later."],
    ["arrowIn", "Dues", "Each flat pays 1,000 tTRY into the vault."],
  ];
  return (
    <div className="mx-auto max-w-3xl">
      <PageTitle
        eyebrow="Live demo · Solana devnet"
        title="Set up a demo building"
        subtitle="One click creates a building on a public test network. No sign-up, only test money, and the app pays every network fee."
      />
      <Card className="mt-6 overflow-hidden">
        <ol className="grid gap-px bg-slate-100 sm:grid-cols-5">
          {steps.map(([icon, t, d], i) => (
            <li key={t} className="bg-white p-4">
              <div className="flex items-center gap-2">
                <IconTile name={icon} tone="emerald" size="sm" />
                <span className="text-xs font-semibold text-slate-400">0{i + 1}</span>
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-900">{t}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{d}</p>
            </li>
          ))}
        </ol>
        <div className="border-t border-slate-100 p-5">
          <label className="block text-sm font-semibold text-slate-800" htmlFor="wallet-flat">
            Optional: your own wallet as flat 6
          </label>
          <p className="mt-0.5 text-xs text-slate-500">
            The building then has 6 flats (4 approvals needed). Flat 6&apos;s votes and dues can only be signed in your
            wallet (e.g. Phantom on Devnet). The app never holds its key, and your wallet pays no fees.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              id="wallet-flat"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder={connected ? "Or paste another wallet address" : "Connect a wallet (top right) or paste its address"}
              spellCheck={false}
              className="h-10 min-w-0 flex-1 rounded-xl border border-slate-300 px-3 font-mono text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
            />
            {connected && address.trim() !== connected.toBase58() && (
              <Button variant="soft" icon="wallet" onClick={() => setAddress(connected.toBase58())}>
                Use my connected wallet
              </Button>
            )}
          </div>
          {addressError && <p className="mt-1 text-xs font-medium text-red-700">{addressError}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 p-5">
          <p className="text-xs text-slate-500">Takes about 30–60 seconds on the public test network.</p>
          <Button size="lg" icon="home" onClick={() => onSetup(wallet)} disabled={!!busy || !!addressError}>
            {busy ? "Setting up…" : "Set up demo building"}
          </Button>
        </div>
      </Card>
    </div>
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
  const manager = demoAccounts.find((d) => d.name === "Manager");
  const flats = demoAccounts.filter((d) => d.name !== "Manager");
  return (
    <div className="space-y-4">
      {wallet && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <Icon name="info" className="mt-0.5 h-5 w-5 shrink-0" />
          <span>
            <span className="font-mono">{shortAddress(wallet.publicKey)}</span> is neither the manager nor a flat owner
            of {state.name}, so it only sees the public totals. Pick an account with a role below.
          </span>
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="flex flex-col p-5">
          <div className="flex items-center gap-3">
            <IconTile name="receipt" tone="violet" />
            <div>
              <p className="font-semibold text-slate-900">Manager</p>
              <p className="text-sm text-slate-500">Adds invoices and pays the approved ones.</p>
            </div>
          </div>
          <ul className="mt-4 space-y-1.5 text-sm text-slate-600">
            {["Add an invoice with its receipt", "Pay a payment once the flats approve", "Try to cheat: the rules say no"].map((t) => (
              <li key={t} className="flex items-center gap-2">
                <Icon name="check" className="h-4 w-4 text-violet-600" />
                {t}
              </li>
            ))}
          </ul>
          <div className="mt-auto pt-5">
            {manager && (
              <Button variant="violet" className="w-full" onClick={() => onConnect(manager)}>
                Continue as Manager
              </Button>
            )}
          </div>
        </Card>
        <Card className="flex flex-col p-5">
          <div className="flex items-center gap-3">
            <IconTile name="users" tone="emerald" />
            <div>
              <p className="font-semibold text-slate-900">Resident</p>
              <p className="text-sm text-slate-500">Pays dues and approves or rejects payments.</p>
            </div>
          </div>
          <ul className="mt-4 space-y-1.5 text-sm text-slate-600">
            {["Pay the monthly dues", "Check each receipt before voting", `One vote per flat, ${state.threshold} of ${state.totalFlats} needed`].map((t) => (
              <li key={t} className="flex items-center gap-2">
                <Icon name="check" className="h-4 w-4 text-emerald-600" />
                {t}
              </li>
            ))}
          </ul>
          <div className="mt-auto grid grid-cols-5 gap-2 pt-5">
            {flats.map((d) => (
              <button
                key={d.name}
                onClick={() => onConnect(d)}
                className="h-10 rounded-xl bg-emerald-50 text-sm font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200 transition hover:bg-emerald-100"
                title={`Continue as ${d.name}`}
              >
                {d.name.replace("Flat ", "")}
              </button>
            ))}
          </div>
          <p className="mt-2 text-center text-xs text-slate-500">Choose a flat number</p>
        </Card>
      </div>
      <button
        onClick={onOpenPicker}
        className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-white/60 p-4 text-left transition hover:border-emerald-600 hover:bg-white"
      >
        <IconTile name="wallet" tone="slate" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-slate-900">
            {demo.walletFlat ? `Flat ${demo.walletFlat.flatNo} belongs to your wallet` : "Use your own wallet"}
          </span>
          <span className="block text-sm text-slate-500">
            Connect Phantom or another Solana wallet. You approve every action in it; the app pays the fees.
          </span>
        </span>
        <Icon name="chevron" className="h-5 w-5 text-slate-400" />
      </button>
    </div>
  );
}

/** A resident's own flat: what it has paid, and paying this month's dues. */
function ResidentCard(props: { flat: FlatView; ownWallet: boolean; busy: string | null; onPay: () => void }) {
  const { flat, ownWallet, busy, onPay } = props;
  return (
    <Card className="overflow-hidden">
      <div className="bg-gradient-to-br from-emerald-700 to-emerald-900 p-5 text-white">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium text-emerald-100">Your flat</p>
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/15">
            <Icon name="home" className="h-5 w-5" />
          </span>
        </div>
        <p className="mt-2 text-3xl font-semibold tracking-tight">Flat {flat.no}</p>
        <p className="mt-3 text-sm text-emerald-100">Paid so far</p>
        <p className="text-xl font-semibold tabular-nums">{formatTry(flat.totalPaid)}</p>
      </div>
      <div className="space-y-3 p-5">
        <Button icon="wallet" size="lg" className="w-full" onClick={onPay} disabled={!!busy}>
          Pay monthly dues · {formatTry(MONTHLY_DUES)}
        </Button>
        <p className="text-xs leading-relaxed text-slate-500">
          {ownWallet ? "You approve the payment in your wallet. " : ""}Network fees are paid by the app. Demo: the test
          lira is created on the spot; in production it comes from your bank account.
        </p>
      </div>
    </Card>
  );
}

/** The four steps of a payment, and what to do next, based on what is on-chain right now. */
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
    w ? (
      <Button size="sm" variant="secondary" onClick={() => onConnect(w)}>
        {label} →
      </Button>
    ) : null;

  let step = 1;
  let body: React.ReactNode = (
    <>
      The manager adds an invoice with its receipt (try <b>Use a sample receipt</b>). Its fingerprint is recorded
      on-chain with the payment proposal.
    </>
  );
  let action: React.ReactNode = role !== "manager" ? connectButton(manager, "Continue as Manager") : null;

  if (active) {
    const passed = active.yes >= state.threshold;
    if (!passed) {
      const need = state.threshold - active.yes;
      step = 2;
      body = (
        <>
          <b>
            {need} more approval{need === 1 ? "" : "s"} needed.
          </b>{" "}
          Money leaves the vault only when {state.threshold} of {state.totalFlats} flats approve. Connect as a flat, check
          the receipt and approve.
        </>
      );
      const next = typeof role === "number" ? flats[role % flats.length] : flats[0];
      action = connectButton(next, `Continue as ${next?.name ?? "a flat"}`);
    } else {
      step = 3;
      body = (
        <>
          <b>Majority reached.</b> The manager presses <b>Pay now</b>; the program checks the votes again and pays the
          supplier directly, never the manager.
        </>
      );
      action = role !== "manager" ? connectButton(manager, "Continue as Manager") : null;
    }
  } else if (executed) {
    step = 4;
    body = (
      <>
        <b>Paid.</b> Every payment is listed under Completed transactions with its date and amount. On the Manager page,
        try the cheating tests: the rules reject them.
      </>
    );
    action = role !== "manager" ? connectButton(manager, "Continue as Manager") : null;
  }

  const labels = ["Invoice added", "Flats approve", "Manager pays", "Verified"];
  return (
    <Card className="p-4 sm:p-5">
      <ol className="grid grid-cols-4 gap-2">
        {labels.map((l, i) => {
          const n = i + 1;
          const done = n < step || (step === 4 && n === 4);
          const current = n === step && step !== 4;
          return (
            <li key={l} className="min-w-0">
              <div className={`h-1.5 rounded-full ${done ? "bg-emerald-600" : current ? "bg-emerald-300" : "bg-slate-100"}`} />
              <p
                className={`mt-2 flex items-center gap-1.5 truncate text-xs font-semibold ${
                  done ? "text-emerald-700" : current ? "text-slate-900" : "text-slate-400"
                }`}
              >
                {done ? <Icon name="check" className="h-3.5 w-3.5 shrink-0" /> : <span className="tabular-nums">{n}.</span>}
                <span className="truncate">{l}</span>
              </p>
            </li>
          );
        })}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 px-4 py-3">
        <Icon name="info" className="h-5 w-5 shrink-0 text-emerald-700" />
        <p className="min-w-0 flex-1 text-sm text-slate-700">{body}</p>
        {action}
      </div>
    </Card>
  );
}

/** Completed transactions of the vault, read from the chain: date, what it was, and the amount. */
function TransactionsCard(props: {
  history: VaultTx[] | null;
  historyError: boolean;
  state: ChainState;
  demo: Demo;
  supplierName: (pk: PublicKey) => string;
  title?: string;
}) {
  const { history, historyError, state, demo, supplierName, title = "Completed transactions" } = props;
  const flatByPda = new Map(state.flats.map((f) => [pda.flat(demo.apartment, f.no).toBase58(), f.no]));
  const proposalByPda = new Map(state.proposals.map((p) => [p.address.toBase58(), p]));
  const rows = (history ?? []).map((t) => {
    const flatNo = t.accounts.map((a) => flatByPda.get(a)).find((n) => n !== undefined);
    const proposal = t.accounts.map((a) => proposalByPda.get(a)).find((p) => p !== undefined);
    const what =
      t.delta > 0
        ? flatNo !== undefined
          ? `Dues · Flat ${flatNo}`
          : "Money in"
        : proposal && proposal.kind.type === "payment"
          ? supplierName(proposal.kind.recipient)
          : "Payment";
    const detail = t.delta < 0 ? (proposal ? `Payment #${proposal.id}${proposal.description ? ` · ${proposal.description}` : ""}` : undefined) : undefined;
    return { t, what, detail };
  });
  return (
    <Card>
      <CardHeader
        icon="list"
        tone="emerald"
        title={title}
        subtitle="Read directly from the chain"
        count={history ? rows.length : undefined}
      />
      {history === null && !historyError && (
        <div className="space-y-3 p-5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="h-9 w-9 rounded-xl" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3 w-2/3" />
                <Skeleton className="h-2.5 w-1/3" />
              </div>
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      )}
      {history === null && historyError && (
        <EmptyState icon="clock" title="The test network is busy" body="Transactions will appear here in a moment." />
      )}
      {history && rows.length === 0 && <EmptyState icon="list" title="No transactions yet" />}
      {rows.length > 0 && (
        <ul className="max-h-[520px] divide-y divide-slate-100 overflow-y-auto">
          {rows.map(({ t, what, detail }) => {
            const incoming = t.delta > 0;
            return (
              <li key={t.signature}>
                <a
                  href={explorerTx(t.signature)}
                  target="_blank"
                  rel="noreferrer"
                  title="Check it on the block explorer"
                  className="flex items-center gap-3 px-5 py-3 transition hover:bg-slate-50"
                >
                  <span
                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1 ring-inset ${
                      incoming ? "bg-emerald-50 text-emerald-700 ring-emerald-100" : "bg-slate-50 text-slate-600 ring-slate-200"
                    }`}
                  >
                    <Icon name={incoming ? "arrowIn" : "arrowOut"} className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-900">{what}</span>
                    <span className="flex items-center gap-1 truncate text-xs text-slate-500">
                      {detail ? <span className="truncate">{detail}</span> : <span>View on Solana Explorer</span>}
                      <Icon name="external" className="h-3 w-3 shrink-0 text-slate-400" />
                    </span>
                  </span>
                  <span
                    className={`whitespace-nowrap text-sm font-semibold tabular-nums ${incoming ? "text-emerald-700" : "text-slate-900"}`}
                  >
                    {incoming ? "+" : "−"}
                    {formatTry(Math.abs(t.delta))}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** The open wallet-change proposal for a flat: active on-chain, not rejected by the votes, not expired. */
function openWalletChange(state: ChainState, flatNo: number): ProposalView | undefined {
  return state.proposals.find(
    (p) =>
      p.status === "active" &&
      p.kind.type === "changeWallet" &&
      p.kind.flatNo === flatNo &&
      p.no <= state.totalFlats - state.threshold &&
      state.fetchedAt <= p.deadline,
  );
}

/** Short address that links to Solana Explorer. */
function AddressLink({ address, label }: { address: PublicKey; label?: string }) {
  return (
    <a
      href={explorerAddress(address.toBase58())}
      target="_blank"
      rel="noreferrer"
      title={`${address.toBase58()} on Solana Explorer`}
      className="inline-flex items-center gap-1 font-mono text-[13px] text-slate-700 underline decoration-slate-300 underline-offset-2 hover:text-emerald-700 hover:decoration-emerald-600"
    >
      {label ?? shortAddress(address)}
      <Icon name="external" className="h-3.5 w-3.5 shrink-0 text-slate-400" />
    </a>
  );
}

/**
 * The building on-chain: the shared vault (a program-owned account) and every flat with the wallet
 * registered to it in the contract and what it has paid into the vault.
 */
function VaultFlatsCard({ state, demo, me }: { state: ChainState; demo: Demo; me: PublicKey | null }) {
  const paid = state.flats.reduce((s, f) => s + f.totalPaid, 0);
  const pending = (flatNo: number) => openWalletChange(state, flatNo);
  return (
    <Card>
      <CardHeader
        icon="vault"
        tone="emerald"
        title="Shared vault and flats"
        subtitle="Every flat's dues go into one vault on Solana. Each flat is bound to its own wallet in the contract."
      />
      <div className="grid gap-px bg-slate-100 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <div className="bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Vault balance</p>
          <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums text-slate-900">{formatTry(state.vault)}</p>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500">Vault address</dt>
              <dd>
                <AddressLink address={demo.vault} />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500">Owner</dt>
              <dd className="text-right font-medium text-slate-800">The program (PDA)</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500">Program</dt>
              <dd>
                <AddressLink address={PROGRAM_ID} />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500">Dues paid in</dt>
              <dd className="font-medium tabular-nums text-slate-800">{formatTry(paid)}</dd>
            </div>
          </dl>
          <p className="mt-4 flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 ring-1 ring-inset ring-emerald-100">
            <Icon name="lock" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              This vault belongs to the program, not to a person. Money can only leave it after{" "}
              <b>
                {state.threshold} of {state.totalFlats} flats
              </b>{" "}
              approve a payment.
            </span>
          </p>
        </div>
        <div className="overflow-x-auto bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-5 py-3">Flat</th>
                <th className="px-3 py-3">Wallet (on-chain owner)</th>
                <th className="px-5 py-3 text-right">Paid into vault</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {state.flats.map((f) => {
                const mine = !!me && f.owner.equals(me);
                const change = pending(f.no);
                return (
                  <tr key={f.no} className={mine ? "bg-emerald-50/50" : undefined}>
                    <td className="whitespace-nowrap px-5 py-3">
                      <span className="inline-flex items-center gap-2 font-semibold text-slate-900">
                        <span className="grid h-7 w-7 place-items-center rounded-lg bg-slate-100 text-xs tabular-nums text-slate-700">
                          {f.no}
                        </span>
                        Flat {f.no}
                        {mine && <Badge tone="emerald">You</Badge>}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <AddressLink address={f.owner} />
                      {change && change.kind.type === "changeWallet" && (
                        <span className="mt-1 block text-xs text-amber-700">
                          Change to {shortAddress(change.kind.newOwner)} proposed (#{change.id})
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-medium tabular-nums text-slate-900">
                      {formatTry(f.totalPaid)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}

/** A flat owner registers a new wallet for their flat, through an on-chain ChangeWallet proposal. */
function ChangeWalletCard(props: {
  state: ChainState;
  flatNo: number;
  busy: string | null;
  onPropose: (newOwner: PublicKey) => Promise<boolean | undefined>;
}) {
  const { state, flatNo, busy, onPropose } = props;
  const [address, setAddress] = useState("");
  const current = state.flats.find((f) => f.no === flatNo)?.owner;
  const open = openWalletChange(state, flatNo);
  let target: PublicKey | null = null;
  let error = "";
  if (address.trim()) {
    try {
      target = new PublicKey(address.trim());
      if (current && target.equals(current)) error = "That is already this flat's wallet.";
    } catch {
      error = "That is not a valid Solana address.";
    }
  }
  return (
    <Card>
      <CardHeader icon="wallet" tone="violet" title="Change my wallet" subtitle={`Bind flat ${flatNo} to another wallet`} />
      <div className="space-y-3 p-5">
        <p className="text-sm text-slate-600">
          Paste the wallet you want to use (e.g. your Phantom address). The contract records it as a{" "}
          <b>ChangeWallet</b> proposal; it takes effect after {state.threshold} of {state.totalFlats} flats approve, so a
          stolen key can&apos;t quietly take a flat over.
        </p>
        {open && open.kind.type === "changeWallet" ? (
          <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
            <Icon name="clock" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Proposal #{open.id} to switch to <span className="font-mono">{shortAddress(open.kind.newOwner)}</span> is
              open: {open.yes} of {state.threshold} approvals.
            </span>
          </p>
        ) : (
          <>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="New wallet address"
              spellCheck={false}
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
            />
            {error && <p className="text-xs font-medium text-red-700">{error}</p>}
            <Button
              variant="secondary"
              icon="wallet"
              className="w-full"
              disabled={!!busy || !target || !!error}
              onClick={async () => {
                if (target && (await onPropose(target))) setAddress("");
              }}
            >
              Propose wallet change
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}

/** Key figures of the building. */
function Kpis({ state }: { state: ChainState }) {
  const paid = state.flats.reduce((s, f) => s + f.totalPaid, 0);
  const spent = state.proposals
    .filter((p) => p.status === "executed" && p.kind.type === "payment")
    .reduce((s, p) => s + (p.kind.type === "payment" ? p.kind.amount : 0), 0);
  const open = state.proposals.filter((p) => p.status === "active").length;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-950 p-5 text-white shadow-[0_12px_32px_-16px_rgba(4,120,87,0.6)]">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium text-emerald-100">Shared vault</p>
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/15">
            <Icon name="vault" className="h-4 w-4" />
          </span>
        </div>
        <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums">{formatTry(state.vault)}</p>
        <p className="mt-1 flex items-center gap-1 text-xs text-emerald-100">
          <Icon name="lock" className="h-3.5 w-3.5" /> Owned by the program, not a person
        </p>
      </div>
      <StatTile icon="arrowIn" tone="emerald" label="Dues collected" value={formatTry(paid)} hint={`From ${state.totalFlats} flats`} />
      <StatTile icon="arrowOut" tone="slate" label="Approved and paid" value={formatTry(spent)} hint="Only with a majority vote" />
      <StatTile
        icon="vote"
        tone="violet"
        label="Approval rule"
        value={`${state.threshold} of ${state.totalFlats}`}
        hint={`${open} open vote${open === 1 ? "" : "s"} · nobody can withdraw alone`}
      />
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
    <Card id="add-invoice" className="scroll-mt-24">
      <CardHeader
        icon="receipt"
        tone="violet"
        title="Add an invoice"
        subtitle="The receipt's fingerprint (SHA-256) is recorded on-chain with the proposal, so it can't be swapped later."
        right={
          <div className="flex flex-col items-end gap-1">
            <Button size="sm" variant="soft" icon="sparkles" onClick={() => loadSample("genuine")} disabled={reading}>
              Use a sample receipt
            </Button>
            <button
              onClick={() => loadSample("fake")}
              disabled={reading}
              className="text-xs text-slate-500 underline decoration-dotted hover:text-red-700"
            >
              or try a tampered one
            </button>
          </div>
        }
      />

      <div className="grid gap-6 p-5 md:grid-cols-[200px_1fr]">
        <div>
          <label className="grid aspect-[3/4] cursor-pointer place-items-center overflow-hidden rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 text-center text-sm text-slate-500 transition hover:border-emerald-600 hover:bg-emerald-50/40">
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="Receipt" className="h-full w-full object-cover" />
            ) : (
              <span className="flex flex-col items-center gap-2 p-4">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-slate-500 ring-1 ring-slate-200">
                  <Icon name="upload" className="h-5 w-5" />
                </span>
                <span className="font-medium text-slate-700">Upload receipt photo</span>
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
              className="mt-3 inline-flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-violet-700 px-3 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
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
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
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
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
            />
          </Field>
          {tooMuch && <Warn>The vault doesn&apos;t hold that much ({formatTry(vault)}).</Warn>}

          <Field label={`Description (${descBytes}/200 bytes)`}>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. November elevator maintenance"
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
            />
          </Field>

          <Button
            icon="vote"
            onClick={submit}
            disabled={!!busy || !hash || !amountKurus || tooMuch || descBytes > 200 || duplicate || contentUsedIn !== undefined || blockedReasons.length > 0}
          >
            Add invoice and open the vote
          </Button>
          {!hash && <p className="text-xs text-slate-400">A receipt is required to open a payment proposal.</p>}
          {blockedReasons.length > 0 && (
            <p className="text-xs font-medium text-red-700">Blocked: {blockedReasons.join(" · ")}</p>
          )}
        </div>
      </div>
    </Card>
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
      <span className="mb-1.5 block text-sm font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
      <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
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
      <>
        Flat {p.kind.flatNo}: new wallet <span className="font-mono">{shortAddress(p.kind.newOwner)}</span>
      </>
    ) : (
      <>Change the manager</>
    );

  return (
    <>
      <Card>
        <CardHeader
          icon="vote"
          tone="amber"
          title="Open for voting"
          subtitle={`Money moves only after ${state.threshold} of ${state.totalFlats} flats approve`}
          count={open.length}
        />
        {open.length === 0 && (
          <EmptyState
            icon="vote"
            title="Nothing to vote on"
            body={
              mode === "manager"
                ? "Add an invoice below to open a vote."
                : "New invoices from the manager will appear here for your approval."
            }
          />
        )}
        <div className="divide-y divide-slate-100">
          {open.map((a) => {
            const { p } = a;
            const isMine = mode === "manager" && p.proposer.equals(state.manager);
            return (
              <article key={p.address.toBase58()} className="p-5">
                <div className="flex flex-col gap-5 sm:flex-row">
                  <ReceiptThumb ver={a.ver} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold tabular-nums text-slate-400">#{p.id}</span>
                      <StatusBadge a={a} />
                      {a.unverified && <UnverifiedTag />}
                    </div>
                    {p.kind.type === "payment" ? (
                      <>
                        <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-slate-900">
                          {formatTry(p.kind.amount)}
                        </p>
                        <p className="text-sm font-medium text-slate-700">to {supplierName(p.kind.recipient)}</p>
                      </>
                    ) : (
                      <h3 className="mt-2 font-semibold">{title(p)}</h3>
                    )}
                    {p.description && <p className="mt-1 text-sm text-slate-500">{p.description}</p>}
                    <div className="mt-3 space-y-1">
                      {p.kind.type === "payment" && <ReceiptVerification ver={a.ver} hash={p.receiptHash} active />}
                      {p.kind.type === "payment" && a.ver?.status === "verified" && <EInvoiceBadge checks={a.proposalChecks} />}
                      {a.aiWarnings.map((w, i) => (
                        <p key={i} className="text-xs font-medium text-amber-800">
                          ⚠ AI warning: {w}
                        </p>
                      ))}
                    </div>
                    {a.warnings.length > 0 && (
                      <div className="mt-3 space-y-2">
                        {a.warnings.map((w, i) => (
                          <Warn key={i}>{w}</Warn>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="w-full shrink-0 rounded-xl bg-slate-50 p-4 sm:w-64">
                    <div className="flex items-baseline justify-between">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Approvals</p>
                      <p className="text-sm font-semibold tabular-nums text-slate-900">
                        {p.yes} <span className="font-normal text-slate-400">/ {state.threshold}</span>
                      </p>
                    </div>
                    <div className="mt-2">
                      <VoteBar yes={p.yes} no={p.no} total={state.totalFlats} threshold={state.threshold} />
                    </div>
                    <VoteTotals a={a} threshold={state.threshold} />
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      {a.passed ? (
                        mode === "manager" ? (
                          <Button variant="violet" icon="arrowOut" className="w-full" onClick={() => onExecute(p)} disabled={!!busy}>
                            {p.kind.type === "payment" ? "Pay now" : "Execute"}
                          </Button>
                        ) : (
                          <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-800">
                            <Icon name="check" className="h-4 w-4" /> Approved. The manager can pay it.
                          </p>
                        )
                      ) : mode === "resident" ? (
                        p.myVote === null ? (
                          <>
                            <Button
                              size="sm"
                              icon="check"
                              className="flex-1"
                              onClick={() => onVote(p, true)}
                              disabled={!!busy || a.blockApprove}
                              title={a.blockApprove ? "Blocked by a receipt check" : undefined}
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              icon="x"
                              className="flex-1"
                              onClick={() => onVote(p, false)}
                              disabled={!!busy}
                            >
                              Reject
                            </Button>
                          </>
                        ) : (
                          <p className="flex items-center gap-1.5 text-sm font-medium text-slate-700">
                            <Icon name="check" className="h-4 w-4 text-emerald-700" /> You voted {p.myVote ? "Yes" : "No"}
                          </p>
                        )
                      ) : (
                        <p className="flex items-center gap-1.5 text-xs text-slate-500">
                          <Icon name="clock" className="h-4 w-4" /> Waiting for the flats. Managers don&apos;t vote.
                        </p>
                      )}
                    </div>
                    {isMine && (
                      <button
                        onClick={() => onCancel(p)}
                        disabled={!!busy}
                        className="mt-3 text-xs font-medium text-slate-400 hover:text-red-600 disabled:opacity-40"
                      >
                        Withdraw this proposal
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </Card>

      <Card>
        <CardHeader icon="clock" title="Closed proposals" subtitle="Paid, rejected or withdrawn" count={done.length} />
        {done.length === 0 && <EmptyState icon="clock" title="No closed proposals yet" />}
        <ul className="divide-y divide-slate-100">
          {done.map((a) => {
            const { p } = a;
            const isOpen = openDetail === p.id;
            return (
              <li key={p.address.toBase58()}>
                <button
                  onClick={() => setOpenDetail(isOpen ? null : p.id)}
                  aria-expanded={isOpen}
                  aria-label={`Details of proposal #${p.id}`}
                  className="flex w-full flex-wrap items-center gap-3 px-5 py-3.5 text-left transition hover:bg-slate-50"
                >
                  <span className="text-xs font-semibold tabular-nums text-slate-400">#{p.id}</span>
                  <StatusBadge a={a} />
                  {a.unverified && <UnverifiedTag />}
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900">{title(p)}</span>
                  <span className="text-xs tabular-nums text-slate-500">
                    {p.yes} Yes · {p.no} No · {a.notVoted} not voted
                  </span>
                  <Icon name="chevron" className={`h-4 w-4 text-slate-400 transition ${isOpen ? "rotate-90" : ""}`} />
                </button>
                {isOpen && (
                  <div className="px-5 pb-4">
                    <ProposalDetail a={a} totalFlats={state.totalFlats} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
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
  return (
    <a href={ver.url} target="_blank" rel="noreferrer" className="block shrink-0" title="Open the verified receipt">
      {/* eslint-disable-next-line @next/next/no-img-element -- data URL of the verified receipt */}
      <img
        src={ver.url}
        alt="Receipt"
        className="h-36 w-28 rounded-xl border border-slate-200 bg-white object-cover shadow-sm transition hover:shadow-md"
      />
    </a>
  );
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
    <span title="No e-invoice QR code: seller, amount and invoice can't be checked automatically">
      <Badge tone="solidRed">Unverified receipt</Badge>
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
    executed: ["Paid", "emerald"],
    cancelled: ["Withdrawn", "slate"],
    passed: ["Approved · ready to pay", "violet"],
    rejected: ["Rejected", "red"],
    expired: ["Voting ended", "slate"],
    active: ["Voting", "amber"],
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
  const [label, tone] = map[key];
  return (
    <Badge tone={tone} dot>
      {label}
    </Badge>
  );
}

/** One segment per flat: approvals fill from the left, rejections from the right; the line marks the threshold. */
function VoteBar({ yes, no, total, threshold }: { yes: number; no: number; total: number; threshold: number }) {
  return (
    <div className="relative">
      <div className="flex gap-1" role="img" aria-label={`${yes} approvals, ${no} rejections, ${threshold} of ${total} needed`}>
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={`h-2.5 flex-1 rounded-full ${i < yes ? "bg-emerald-600" : i >= total - no ? "bg-red-400" : "bg-slate-200"}`}
          />
        ))}
      </div>
      <span
        className="absolute -top-1 h-[18px] w-0.5 rounded bg-slate-900"
        style={{ left: `calc(${(threshold / total) * 100}% - 3px)` }}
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
    <Card>
      <CardHeader
        icon="shield"
        tone="red"
        title="Dishonest manager test"
        subtitle="Try to cheat with the manager's own access. The program must reject both."
      />
      <div className="space-y-2 p-5">
        <Button variant="danger" icon="vault" className="w-full" onClick={onWithdraw} disabled={!!busy}>
          Withdraw the vault directly
        </Button>
        <Button variant="dangerSoft" icon="home" className="w-full" onClick={onFakeFlat} disabled={!!busy}>
          Add a fake flat {fakeFlatNo}
        </Button>
        <p className="pt-1 text-xs text-slate-500">The result appears at the bottom of the screen.</p>
      </div>
    </Card>
  );
}

// --- Status notice (replaces the activity log) ---

/** Latest result of an action, shown briefly at the bottom of the screen. */
function Notice({ notice, busy, onClose }: { notice: LogEntry | null; busy: string | null; onClose: () => void }) {
  if (!notice && !busy) return null;
  const kind = busy ? "busy" : (notice?.kind ?? "info");
  const style = {
    busy: ["clock", "text-violet-600"],
    err: ["alert", "text-red-600"],
    ok: ["check", "text-emerald-600"],
    info: ["info", "text-slate-500"],
  } as const;
  const [icon, color] = style[kind];
  return (
    <div className="fixed inset-x-0 bottom-5 z-40 flex justify-center px-4" role="status" aria-live="polite">
      <div className="flex w-full max-w-xl items-start gap-3 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 text-sm text-slate-800 shadow-[0_16px_40px_-12px_rgba(15,23,42,0.25)] backdrop-blur">
        <span className={`mt-0.5 shrink-0 ${color} ${busy ? "animate-pulse" : ""}`}>
          <Icon name={icon} className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">{busy && !notice ? `${busy}…` : notice?.msg}</span>
        {!busy && (
          <button onClick={onClose} className="shrink-0 text-slate-400 hover:text-slate-700" aria-label="Dismiss">
            <Icon name="x" className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
