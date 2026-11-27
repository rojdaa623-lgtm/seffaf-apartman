import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

/**
 * Devnet demo kurulumu için "sponsor" cüzdanı.
 * Devnet'te airdrop sınırlı olduğu için demo cüzdanlarına SOL'u, sunucuda gizli tutulan
 * ve faucet'ten doldurulan bir sponsor cüzdan gönderir.
 *
 * Ayar: SPONSOR_SECRET_KEY = sponsor cüzdanın gizli anahtarı (JSON sayı dizisi).
 * Yalnızca devnet içindir; gerçek değeri olan bir cüzdan buraya KONMAZ.
 */

const MANAGER_SOL = 0.15; // apartman, kasa, token, daire ve öneri hesaplarının kirası
const RESIDENT_SOL = 0.02; // oy kayıtları ve işlem ücretleri
const MAX_RESIDENTS = 5;

// Basit kötüye kullanım koruması (sunucu örneği başına): IP başına saatte 3 kurulum.
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= 3) return true;
  hits.set(ip, [...recent, now]);
  return false;
}

function sponsor(): Keypair | null {
  const raw = process.env.SPONSOR_SECRET_KEY;
  if (!raw) return null;
  try {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  } catch {
    return null;
  }
}

function rpcUrl(): string {
  return (
    process.env.SOLANA_RPC_URL ||
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
    "https://api.devnet.solana.com"
  );
}

export async function POST(request: Request) {
  const kp = sponsor();
  if (!kp) return Response.json({ configured: false });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "yerel";
  if (rateLimited(ip)) {
    return Response.json({ error: "Çok fazla demo kurulumu. Biraz sonra tekrar deneyin." }, { status: 429 });
  }

  let manager: PublicKey;
  let residents: PublicKey[];
  try {
    const body = (await request.json()) as { manager?: string; residents?: string[] };
    manager = new PublicKey(body.manager ?? "");
    residents = (body.residents ?? []).map((r) => new PublicKey(r));
  } catch {
    return Response.json({ error: "Geçersiz cüzdan adresi" }, { status: 400 });
  }
  if (residents.length > MAX_RESIDENTS) {
    return Response.json({ error: "Çok fazla cüzdan" }, { status: 400 });
  }

  const connection = new Connection(rpcUrl(), "confirmed");
  const needed = (MANAGER_SOL + residents.length * RESIDENT_SOL + 0.001) * LAMPORTS_PER_SOL;
  const balance = await connection.getBalance(kp.publicKey);
  if (balance < needed) {
    return Response.json(
      { error: `Sponsor cüzdanda yeterli devnet SOL yok (${(balance / LAMPORTS_PER_SOL).toFixed(3)} SOL).` },
      { status: 503 },
    );
  }

  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: kp.publicKey,
      toPubkey: manager,
      lamports: Math.round(MANAGER_SOL * LAMPORTS_PER_SOL),
    }),
    ...residents.map((r) =>
      SystemProgram.transfer({
        fromPubkey: kp.publicKey,
        toPubkey: r,
        lamports: Math.round(RESIDENT_SOL * LAMPORTS_PER_SOL),
      }),
    ),
  );

  try {
    const signature = await sendAndConfirmTransaction(connection, tx, [kp], { commitment: "confirmed" });
    return Response.json({ configured: true, signature });
  } catch (e) {
    return Response.json({ error: `SOL gönderilemedi: ${(e as Error).message}` }, { status: 502 });
  }
}
