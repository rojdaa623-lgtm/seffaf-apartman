"use client";

import dynamic from "next/dynamic";

// Uygulama tamamen tarayıcıda çalışır (cüzdanlar, localStorage, Solana bağlantısı).
const Dashboard = dynamic(() => import("./Dashboard"), {
  ssr: false,
  loading: () => <p className="p-8 text-slate-500">Yükleniyor…</p>,
});

export default function ClientRoot() {
  return <Dashboard />;
}
