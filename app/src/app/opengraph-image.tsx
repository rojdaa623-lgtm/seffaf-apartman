import { ImageResponse } from "next/og";

// Link preview image (WhatsApp, X, LinkedIn, Slack…): name, one-line pitch and the mark.
export const alt = "Şeffaf Apartman: apartment dues in a Solana vault no single person can open";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "linear-gradient(135deg, #064e3b 0%, #047857 55%, #10b981 100%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <svg width="96" height="96" viewBox="0 0 40 40">
            <rect width="40" height="40" rx="10" fill="#ffffff" fillOpacity="0.16" />
            <path d="M10 18 L20 10 L30 18 V30 H10 Z" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" />
            <path d="M15.5 23.5 l3 3 l6 -6.5" fill="none" stroke="#a7f3d0" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 56, fontWeight: 700, letterSpacing: -1 }}>Şeffaf Apartman</div>
            <div style={{ fontSize: 28, color: "#a7f3d0" }}>Transparent apartment dues on Solana</div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1.5, maxWidth: 1000 }}>
            Dues in a vault no single person can open.
          </div>
          <div style={{ fontSize: 32, color: "#d1fae5", maxWidth: 1000, lineHeight: 1.35 }}>
            Money moves only when a majority of flats approves a receipt-backed proposal.
          </div>
        </div>
        <div style={{ display: "flex", gap: 16, fontSize: 24, color: "#ecfdf5" }}>
          <span style={{ padding: "8px 18px", borderRadius: 999, background: "rgba(255,255,255,0.16)" }}>Solana devnet</span>
          <span style={{ padding: "8px 18px", borderRadius: 999, background: "rgba(255,255,255,0.16)" }}>Program-owned vault</span>
          <span style={{ padding: "8px 18px", borderRadius: 999, background: "rgba(255,255,255,0.16)" }}>e-Invoice QR checks</span>
        </div>
      </div>
    ),
    size,
  );
}
