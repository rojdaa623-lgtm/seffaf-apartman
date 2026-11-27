"use client";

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
import { Demo, FLAT_COUNT, clearDemo, loadDemo, setupDemo } from "@/lib/demo";
import {
  CATEGORY_LABELS,
  ReceiptInfo,
  StoredReceipt,
  clearReceipts,
  downscale,
  fetchReceipts,
  loadReceipts,
  saveReceipt,
  sha256,
  toHex,
} from "@/lib/receipt";

// ---------------------------------------------------------------------------
// Tipler
// ---------------------------------------------------------------------------

type Role = "manager" | "observer" | number; // number = daire no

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
  myVote: boolean | null; // null = oy vermedi
};

type ChainState = {
  name: string;
  manager: PublicKey;
  totalFlats: number;
  threshold: number;
  vault: number;
  flats: FlatView[];
  proposals: ProposalView[];
  /** Zincirin okunduğu an (saniye). Süre kontrolleri bununla yapılır. */
  fetchedAt: number;
};

// ---------------------------------------------------------------------------
// Ana bileşen
// ---------------------------------------------------------------------------

export default function Dashboard() {
  // Bileşen yalnızca tarayıcıda çalıştığı için (ssr: false) localStorage ilk değerde okunabilir.
  const [demo, setDemo] = useState<Demo | null>(() => loadDemo());
  const [role, setRole] = useState<Role>("manager");
  const [state, setState] = useState<ChainState | null>(null);
  const [netError, setNetError] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<Record<string, StoredReceipt>>(() => loadReceipts());
  // Sunucuda (Neon) daha önce aranmış fiş hash'leri: her yenilemede tekrar sorulmaz.
  const askedReceipts = useRef<Set<string>>(new Set());

  const log = useCallback((msg: string, kind: LogEntry["kind"] = "info", sig?: string) => {
    const time = new Date().toLocaleTimeString("tr-TR");
    setLogs((l) => [{ time, msg, sig, kind }, ...l].slice(0, 80));
  }, []);

  const roleKeypair: Keypair | null = useMemo(() => {
    if (!demo) return null;
    if (role === "manager") return demo.manager;
    if (role === "observer") return null;
    return demo.residents[role - 1];
  }, [demo, role]);

  // Zincirden güncel durumu oku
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

      // Bu tarayıcıda olmayan fiş önizlemelerini sunucudan getir.
      const toAsk = proposals
        .map((pp) => pp.receiptHash)
        .filter((h) => !askedReceipts.current.has(h));
      if (toAsk.length) {
        toAsk.forEach((h) => askedReceipts.current.add(h));
        fetchReceipts(toAsk).then((r) => setReceipts((prev) => ({ ...r, ...prev })));
      }
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (msg.includes("Account does not exist") || msg.includes("could not find account")) {
        // Ağ sıfırlanmış: eski demo artık zincirde yok
        setNetError("Bu demo apartmanı ağda bulunamadı (yerel ağ sıfırlanmış olabilir). Demoyu yeniden kurun.");
      } else {
        setNetError(`Solana ağına bağlanılamadı (${RPC_URL}).`);
      }
    }
  }, [demo, role]);

  // Zinciri düzenli aralıklarla oku (ilk okuma hemen).
  useEffect(() => {
    if (!demo) return;
    const first = setTimeout(refresh, 0);
    const t = setInterval(refresh, 4000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [demo, refresh]);

  // İşlem çalıştırıcı: meşgul durumu + log + hata açıklaması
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
  // Eylemler
  // -------------------------------------------------------------------------

  async function handleSetup() {
    setBusy("Demo kuruluyor");
    try {
      const d = await setupDemo((msg, sig) => log(msg, sig ? "ok" : "info", sig));
      setDemo(d);
      setRole("manager");
    } catch (e) {
      log(`Kurulum hatası: ${explainError(e)}`, "err");
    } finally {
      setBusy(null);
    }
  }

  function handleReset() {
    if (!confirm("Demo sıfırlansın mı? Bu tarayıcıdaki demo cüzdanları silinir.")) return;
    clearDemo();
    clearReceipts();
    setDemo(null);
    setState(null);
    setReceipts({});
    setLogs([]);
  }

  async function vote(p: ProposalView, approve: boolean) {
    if (!demo || typeof role !== "number") return;
    const kp = demo.residents[role - 1];
    await run(
      "Oy",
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
      `Daire ${role} öneri #${p.id} için ${approve ? "ONAY" : "RET"} verdi.`,
    );
  }

  async function execute(p: ProposalView) {
    if (!demo || !roleKeypair || !state) return;
    const kp = roleKeypair;
    await run(
      "Uygulama",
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
        ? `Öneri #${p.id} uygulandı: ${formatTry(p.kind.amount)} kasadan ödendi.`
        : `Öneri #${p.id} uygulandı.`,
    );
  }

  async function cancel(p: ProposalView) {
    if (!demo || !roleKeypair) return;
    const kp = roleKeypair;
    await run(
      "Geri çekme",
      () =>
        programFor(kp)
          .methods.cancelProposal()
          .accountsPartial({ caller: kp.publicKey, apartment: demo.apartment, proposal: p.address })
          .rpc(),
      `Öneri #${p.id} kapatıldı.`,
    );
  }

  async function createPayment(args: {
    recipient: PublicKey;
    amountKurus: number;
    hash: Uint8Array;
    description: string;
    stored: StoredReceipt;
  }) {
    if (!demo) return false;
    const kp = demo.manager;
    const prog = programFor(kp);
    const apt = await prog.account.apartment.fetch(demo.apartment);
    const id = Number(apt.proposalCount.toString());
    const ok = await run(
      "Öneri",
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
      `Harcama önerisi #${id} açıldı: ${formatTry(args.amountKurus)}.`,
    );
    if (ok) {
      saveReceipt(toHex(args.hash), args.stored);
      setReceipts(loadReceipts());
    }
    return ok;
  }

  // --- Saldırı denemeleri (demo için) ---

  async function attackWithdraw() {
    if (!demo || !state) return;
    const m = demo.manager;
    setBusy("Saldırı");
    log("Yönetici kasadan doğrudan kendi hesabına para çekmeyi deniyor…", "info");
    try {
      const ata = await getOrCreateAssociatedTokenAccount(connection, m, demo.mint, m.publicKey);
      const ix = createTransferInstruction(demo.vault, ata.address, m.publicKey, state.vault);
      await sendAndConfirmTransaction(connection, new Transaction().add(ix), [m]);
      log("BEKLENMEYEN: transfer başarılı oldu!", "err");
    } catch (e) {
      log(`Reddedildi ✓ Kasanın sahibi program; yöneticinin imzası geçersiz. (${explainError(e)})`, "ok");
    } finally {
      setBusy(null);
      refresh();
    }
  }

  async function attackFakeFlat() {
    if (!demo) return;
    const m = demo.manager;
    setBusy("Saldırı");
    log("Yönetici sahte bir 6. daire eklemeyi deniyor…", "info");
    try {
      await programFor(m)
        .methods.registerFlat(FLAT_COUNT + 1, Keypair.generate().publicKey)
        .accountsPartial({
          manager: m.publicKey,
          apartment: demo.apartment,
          flat: pda.flat(demo.apartment, FLAT_COUNT + 1),
        })
        .rpc();
      log("BEKLENMEYEN: sahte daire eklendi!", "err");
    } catch (e) {
      log(`Reddedildi ✓ ${explainError(e)}`, "ok");
    } finally {
      setBusy(null);
    }
  }

  // -------------------------------------------------------------------------
  // Görünüm
  // -------------------------------------------------------------------------

  const supplierName = (pk: PublicKey) => {
    if (!demo) return short(pk);
    if (pk.equals(demo.manager.publicKey)) return "Yönetici (kendisi)";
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
        <div className="space-y-6">
          {!demo && <SetupCard onSetup={handleSetup} busy={busy} />}

          {demo && netError && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
              {netError}
            </div>
          )}

          {demo && state && (
            <>
              <Overview state={state} demo={demo} />

              {role === "manager" && (
                <NewPaymentCard
                  demo={demo}
                  vault={state.vault}
                  proposals={state.proposals}
                  busy={busy}
                  onCreate={createPayment}
                />
              )}

              <ProposalsList
                state={state}
                role={role}
                roleKeypair={roleKeypair}
                receipts={receipts}
                busy={busy}
                supplierName={supplierName}
                onVote={vote}
                onExecute={execute}
                onCancel={cancel}
              />

              <FlatsTable state={state} role={role} />

              {role === "manager" && (
                <AttackCard busy={busy} onWithdraw={attackWithdraw} onFakeFlat={attackFakeFlat} />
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
// Parçalar
// ---------------------------------------------------------------------------

function Header(props: {
  demo: Demo | null;
  role: Role;
  setRole: (r: Role) => void;
  roleKeypair: Keypair | null;
  onReset: () => void;
}) {
  const { demo, role, setRole, roleKeypair, onReset } = props;
  const roles: { key: Role; label: string }[] = [
    { key: "manager", label: "Yönetici" },
    ...Array.from({ length: FLAT_COUNT }, (_, i) => ({ key: (i + 1) as Role, label: `Daire ${i + 1}` })),
    { key: "observer", label: "Denetçi" },
  ];
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-700 text-lg font-bold text-white">
            ŞA
          </div>
          <div>
            <h1 className="text-lg font-bold leading-tight">Şeffaf Apartman</h1>
            <p className="text-xs text-slate-500">
              Aidat nereye gitti? Zincirde, herkesin gözü önünde.
            </p>
          </div>
          <span
            className={`ml-2 rounded-full px-2 py-0.5 text-xs font-medium ${
              IS_LOCAL ? "bg-violet-100 text-violet-800" : "bg-sky-100 text-sky-800"
            }`}
          >
            {IS_LOCAL ? "Yerel Solana ağı" : "Solana Devnet"}
          </span>
        </div>

        {demo && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500">Kim olarak bakıyorsun:</span>
            <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
              {roles.map((r) => (
                <button
                  key={String(r.key)}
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
                className="font-mono text-xs text-slate-500 underline decoration-dotted"
              >
                {short(roleKeypair.publicKey)}
              </a>
            )}
            <button onClick={onReset} className="ml-2 text-xs text-slate-400 hover:text-red-600">
              Demoyu sıfırla
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

function SetupCard({ onSetup, busy }: { onSetup: () => void; busy: string | null }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <h2 className="text-2xl font-bold">Demo apartmanını kur</h2>
      <p className="mt-2 max-w-2xl text-slate-600">
        5 daireli bir apartman kurulacak: yönetici ve 5 sakin için test cüzdanları oluşturulur,
        ortak kasa açılır, daireler kaydedilip kurulum kilitlenir ve her daire 1.000 tTRY aidat
        öder. Hepsi gerçek Solana işlemleriyle yapılır.
      </p>
      <ol className="mt-4 grid gap-2 text-sm text-slate-600 sm:grid-cols-2">
        <li>1. Cüzdanlar ve test SOL’u</li>
        <li>2. tTRY token’ı (Türk lirasını temsil eden test token’ı)</li>
        <li>3. Apartman + sahibi program olan ortak kasa</li>
        <li>4. 5 daire kaydı ve kurulum kilidi</li>
        <li>5. Aidat ödemeleri</li>
      </ol>
      <button
        onClick={onSetup}
        disabled={!!busy}
        className="mt-6 rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
      >
        {busy ? "Kuruluyor… (yaklaşık 30 sn)" : "Demo apartmanını kur"}
      </button>
    </section>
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
        <p className="text-sm text-emerald-100">Ortak kasa · {state.name}</p>
        <p className="mt-2 text-3xl font-bold tabular-nums">{formatTry(state.vault)}</p>
        <a
          href={explorerAddress(demo.vault.toBase58())}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-block text-xs text-emerald-100 underline decoration-dotted"
        >
          Kasayı Explorer’da kendin doğrula →
        </a>
      </div>
      <Stat label="Toplanan aidat" value={formatTry(paid)} />
      <Stat label="Onaylanıp harcanan" value={formatTry(spent)} />
      <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600 md:col-span-3">
        <b className="text-slate-900">Kural:</b> Kasadan para çıkması için{" "}
        <b className="text-slate-900">
          {state.totalFlats} daireden en az {state.threshold}
        </b>{" "}
        onay gerekir. Kasanın sahibi bir program: <b className="text-slate-900">yönetici dahil hiç
        kimse</b> tek başına para çekemez.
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

// --- Yeni harcama önerisi ---

function NewPaymentCard(props: {
  demo: Demo;
  vault: number;
  proposals: ProposalView[];
  busy: string | null;
  onCreate: (a: {
    recipient: PublicKey;
    amountKurus: number;
    hash: Uint8Array;
    description: string;
    stored: StoredReceipt;
  }) => Promise<boolean | undefined>;
}) {
  const { demo, vault, proposals, busy, onCreate } = props;
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>("");
  const [hash, setHash] = useState<Uint8Array | null>(null);
  const [ai, setAi] = useState<ReceiptInfo | null>(null);
  const [aiMsg, setAiMsg] = useState<string>("");
  const [reading, setReading] = useState(false);
  const [recipient, setRecipient] = useState<string>(demo.suppliers[0].keypair.publicKey.toBase58());
  const [amount, setAmount] = useState<string>("");
  const [description, setDescription] = useState<string>("");

  const hashHex = hash ? toHex(hash) : "";
  const duplicate = !!hashHex && proposals.some((p) => p.receiptHash === hashHex);
  const toManager = recipient === demo.manager.publicKey.toBase58();
  const amountKurus = Math.round(parseFloat(amount.replace(",", ".")) * KURUS) || 0;
  const tooMuch = amountKurus > vault;
  const descBytes = new TextEncoder().encode(description).length;

  async function onFile(f: File | null) {
    setFile(f);
    setAi(null);
    setAiMsg("");
    if (!f) {
      setPreview("");
      setHash(null);
      return;
    }
    setHash(await sha256(f));
    setPreview(await downscale(f, 600, 0.7));
  }

  async function readWithAi() {
    if (!file) return;
    setReading(true);
    setAiMsg("Yapay zekâ fişi okuyor…");
    try {
      const big = await downscale(file, 1600);
      const res = await fetch("/api/receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: big.split(",")[1], mediaType: "image/jpeg" }),
      });
      const data = await res.json();
      if (data.configured === false) {
        setAiMsg("AI anahtarı henüz tanımlı değil (.env). Bilgileri elle girebilirsiniz.");
      } else if (data.error) {
        setAiMsg(`${data.error} Bilgileri elle girebilirsiniz.`);
      } else {
        const r = data.receipt as ReceiptInfo;
        setAi(r);
        setAiMsg("");
        if (r.toplam_tutar) setAmount(String(r.toplam_tutar));
        setDescription(
          (r.aciklama || `${r.firma} - ${CATEGORY_LABELS[r.kategori] ?? r.kategori}`).slice(0, 180),
        );
        const match = demo.suppliers.find((s) =>
          r.firma.toLocaleLowerCase("tr").includes(s.name.split(" ")[0].toLocaleLowerCase("tr")),
        );
        if (match) setRecipient(match.keypair.publicKey.toBase58());
      }
    } catch {
      setAiMsg("Fiş okunamadı. Bilgileri elle girebilirsiniz.");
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
      stored: { thumb: preview, info: ai ?? undefined },
    });
    if (ok) {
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
      <h2 className="text-lg font-bold">Yeni harcama önerisi</h2>
      <p className="text-sm text-slate-500">
        Fişin fotoğrafını yükle. Fişin parmak izi (SHA-256) zincire yazılır, böylece sonradan değiştirilemez.
      </p>

      <div className="mt-4 grid gap-6 md:grid-cols-[200px_1fr]">
        <div>
          <label className="grid aspect-[3/4] cursor-pointer place-items-center overflow-hidden rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-center text-sm text-slate-500 hover:border-emerald-600">
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="Fiş" className="h-full w-full object-cover" />
            ) : (
              <span className="p-4">Fiş fotoğrafı seç</span>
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
              onClick={readWithAi}
              disabled={reading}
              className="mt-3 w-full rounded-lg bg-violet-700 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
            >
              {reading ? "Okunuyor…" : "Fişi yapay zekâ ile oku"}
            </button>
          )}
        </div>

        <div className="space-y-3">
          {aiMsg && <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">{aiMsg}</p>}
          {ai && <AiSummary info={ai} />}
          {duplicate && (
            <Warn>Bu fiş daha önce bir öneride kullanılmış! Aynı fişle iki kez ödeme istenemez.</Warn>
          )}

          <Field label="Alıcı">
            <select
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            >
              {demo.suppliers.map((s) => (
                <option key={s.name} value={s.keypair.publicKey.toBase58()}>
                  {s.name} ({short(s.keypair.publicKey)})
                </option>
              ))}
              <option value={demo.manager.publicKey.toBase58()}>Yönetici (kendisi)</option>
            </select>
          </Field>
          {toManager && (
            <Warn>Alıcı yöneticinin kendi cüzdanı! Sakinler bu uyarıyı oylarken görecek.</Warn>
          )}

          <Field label="Tutar (tTRY)">
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="örn. 1200"
              inputMode="decimal"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </Field>
          {tooMuch && <Warn>Kasada bu kadar para yok ({formatTry(vault)}).</Warn>}

          <Field label={`Açıklama (${descBytes}/200 bayt)`}>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="örn. Kasım ayı asansör bakımı"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </Field>

          <button
            onClick={submit}
            disabled={!!busy || !hash || !amountKurus || tooMuch || descBytes > 200}
            className="rounded-xl bg-emerald-700 px-5 py-2.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
          >
            Öneriyi oylamaya aç
          </button>
          {!hash && <p className="text-xs text-slate-400">Fiş yüklemeden öneri açılamaz.</p>}
        </div>
      </div>
    </section>
  );
}

function AiSummary({ info }: { info: ReceiptInfo }) {
  return (
    <div className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm">
      <p className="font-semibold text-violet-900">Yapay zekânın okuduğu</p>
      <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-violet-900">
        <dt className="text-violet-600">Firma</dt>
        <dd>{info.firma || "-"}</dd>
        <dt className="text-violet-600">Tarih</dt>
        <dd>{info.tarih || "-"}</dd>
        <dt className="text-violet-600">Toplam / KDV</dt>
        <dd>
          {info.toplam_tutar} TL / {info.kdv} TL
        </dd>
        <dt className="text-violet-600">Kategori</dt>
        <dd>{CATEGORY_LABELS[info.kategori] ?? info.kategori}</dd>
        <dt className="text-violet-600">e-Arşiv karekodu</dt>
        <dd>{info.e_arsiv_karekod_var ? "Var" : "Görünmüyor"}</dd>
      </dl>
      {info.kalemler.length > 0 && (
        <ul className="mt-2 list-inside list-disc text-violet-900">
          {info.kalemler.map((k, i) => (
            <li key={i}>
              {k.ad}: {k.tutar} TL
            </li>
          ))}
        </ul>
      )}
      {info.suphe_uyarilari.map((w, i) => (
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

// --- Öneriler ---

function ProposalsList(props: {
  state: ChainState;
  role: Role;
  roleKeypair: Keypair | null;
  receipts: Record<string, StoredReceipt>;
  busy: string | null;
  supplierName: (pk: PublicKey) => string;
  onVote: (p: ProposalView, approve: boolean) => void;
  onExecute: (p: ProposalView) => void;
  onCancel: (p: ProposalView) => void;
}) {
  const { state, role, roleKeypair, receipts, busy, supplierName, onVote, onExecute, onCancel } = props;
  const now = state.fetchedAt;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold">Öneriler</h2>
      {state.proposals.length === 0 && (
        <p className="mt-2 text-sm text-slate-500">
          Henüz öneri yok. Yönetici olarak bir fiş yükleyip harcama önerisi açabilirsin.
        </p>
      )}
      <div className="mt-4 space-y-4">
        {state.proposals.map((p) => {
          const stored = receipts[p.receiptHash];
          const passed = p.yes >= state.threshold;
          const expired = now > p.deadline;
          const isMine = roleKeypair && p.proposer.equals(roleKeypair.publicKey);
          const toManager = p.kind.type === "payment" && p.kind.recipient.equals(state.manager);
          return (
            <article key={p.address.toBase58()} className="rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-start gap-4">
                {stored?.thumb && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={stored.thumb}
                    alt="Fiş"
                    className="h-28 w-20 rounded-lg border border-slate-200 object-cover"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400">#{p.id}</span>
                    <StatusBadge status={p.status} passed={passed} expired={expired} />
                  </div>
                  <h3 className="mt-1 font-semibold">
                    {p.kind.type === "payment" && (
                      <>
                        {formatTry(p.kind.amount)} → {supplierName(p.kind.recipient)}
                      </>
                    )}
                    {p.kind.type === "changeWallet" && <>Daire {p.kind.flatNo} cüzdan değişikliği</>}
                    {p.kind.type === "changeManager" && <>Yönetici değişikliği → {short(p.kind.newManager)}</>}
                  </h3>
                  <p className="text-sm text-slate-600">{p.description}</p>
                  {toManager && <Warn>Bu ödemenin alıcısı yöneticinin kendisi.</Warn>}
                  {stored?.info?.suphe_uyarilari?.map((w, i) => (
                    <p key={i} className="mt-1 text-xs text-amber-800">
                      ⚠ AI uyarısı: {w}
                    </p>
                  ))}
                  {p.kind.type === "payment" && (
                    <p className="mt-1 truncate font-mono text-[10px] text-slate-400">
                      Fiş hash: {p.receiptHash}
                    </p>
                  )}
                </div>

                <div className="w-full sm:w-56">
                  <VoteBar yes={p.yes} no={p.no} total={state.totalFlats} threshold={state.threshold} />
                  <p className="mt-1 text-xs text-slate-500">
                    {p.yes} evet · {p.no} hayır · gereken {state.threshold}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {typeof role === "number" && p.status === "active" && !expired && p.myVote === null && (
                      <>
                        <button
                          onClick={() => onVote(p, true)}
                          disabled={!!busy}
                          className="rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
                        >
                          Onayla
                        </button>
                        <button
                          onClick={() => onVote(p, false)}
                          disabled={!!busy}
                          className="rounded-lg bg-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-800 hover:bg-slate-300 disabled:opacity-40"
                        >
                          Reddet
                        </button>
                      </>
                    )}
                    {typeof role === "number" && p.myVote !== null && (
                      <span className="text-sm text-slate-600">
                        Oyun: <b>{p.myVote ? "Onay" : "Ret"}</b>
                      </span>
                    )}
                    {roleKeypair && p.status === "active" && passed && (
                      <button
                        onClick={() => onExecute(p)}
                        disabled={!!busy}
                        className="rounded-lg bg-violet-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-40"
                      >
                        {p.kind.type === "payment" ? "Ödemeyi yap" : "Uygula"}
                      </button>
                    )}
                    {isMine && p.status === "active" && (
                      <button
                        onClick={() => onCancel(p)}
                        disabled={!!busy}
                        className="text-xs text-slate-400 hover:text-red-600"
                      >
                        Geri çek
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

function StatusBadge({ status, passed, expired }: { status: ProposalView["status"]; passed: boolean; expired: boolean }) {
  const map = {
    executed: ["Ödendi / uygulandı", "bg-emerald-100 text-emerald-800"],
    cancelled: ["Kapatıldı", "bg-slate-200 text-slate-600"],
    passed: ["Onaylandı, uygulanmayı bekliyor", "bg-violet-100 text-violet-800"],
    expired: ["Süresi doldu", "bg-slate-200 text-slate-600"],
    active: ["Oylamada", "bg-amber-100 text-amber-800"],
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
        title="Eşik"
      />
    </div>
  );
}

// --- Daireler ---

function FlatsTable({ state, role }: { state: ChainState; role: Role }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold">Daireler</h2>
      <table className="mt-3 w-full text-sm">
        <thead className="text-left text-slate-500">
          <tr>
            <th className="py-2">Daire</th>
            <th>Cüzdan</th>
            <th className="text-right">Ödenen aidat</th>
          </tr>
        </thead>
        <tbody>
          {state.flats.map((f) => (
            <tr key={f.no} className={`border-t border-slate-100 ${role === f.no ? "bg-emerald-50" : ""}`}>
              <td className="py-2 font-medium">
                Daire {f.no} {role === f.no && <span className="text-xs text-emerald-700">(sen)</span>}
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

// --- Saldırı denemeleri ---

function AttackCard({ busy, onWithdraw, onFakeFlat }: { busy: string | null; onWithdraw: () => void; onFakeFlat: () => void }) {
  return (
    <section className="rounded-2xl border border-red-200 bg-red-50 p-6">
      <h2 className="text-lg font-bold text-red-900">Kötü niyetli yönetici testi</h2>
      <p className="text-sm text-red-800">
        Sistemi kandırmayı dene. Kontrat bu işlemleri reddetmeli. Sonuç sağdaki işlem kaydında görünür.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          onClick={onWithdraw}
          disabled={!!busy}
          className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-40"
        >
          Kasadan doğrudan para çekmeyi dene
        </button>
        <button
          onClick={onFakeFlat}
          disabled={!!busy}
          className="rounded-xl border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-100 disabled:opacity-40"
        >
          Sahte 6. daire eklemeyi dene
        </button>
      </div>
    </section>
  );
}

// --- İşlem kaydı ---

function ActivityLog({ logs, busy }: { logs: LogEntry[]; busy: string | null }) {
  return (
    <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:sticky lg:top-6">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">İşlem kaydı</h2>
        {busy && <span className="animate-pulse text-xs text-violet-700">{busy}…</span>}
      </div>
      <p className="text-xs text-slate-500">Her satır bir Solana işlemi. Bağlantıdan kendin doğrula.</p>
      <ul className="mt-3 max-h-[70vh] space-y-2 overflow-y-auto text-sm">
        {logs.length === 0 && <li className="text-slate-400">Henüz işlem yok.</li>}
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
                işlem ↗
              </a>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}
