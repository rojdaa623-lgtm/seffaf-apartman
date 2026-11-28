"use client";

import dynamic from "next/dynamic";

// The demo runs entirely in the browser (wallets, localStorage, Solana connection).
const Dashboard = dynamic(() => import("./Dashboard"), {
  ssr: false,
  loading: () => <p className="p-8 text-slate-500">Loading the demo…</p>,
});

export default function ClientRoot() {
  return <Dashboard />;
}
