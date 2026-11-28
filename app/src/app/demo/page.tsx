import type { Metadata } from "next";
import ClientRoot from "@/components/ClientRoot";

export const metadata: Metadata = {
  title: "Live demo · Şeffaf Apartman",
  description: "Play the manager and five residents of a demo building on Solana devnet.",
};

export default function DemoPage() {
  return <ClientRoot />;
}
