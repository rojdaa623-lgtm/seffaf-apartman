import type { Metadata } from "next";
import ClientRoot from "@/components/ClientRoot";

export const metadata: Metadata = {
  title: "Live demo · Şeffaf Apartman",
  description: "Connect as the manager or a resident of a demo building on Solana devnet.",
};

/**
 * The demo app lives in this layout, so the connected wallet and the building stay loaded while
 * moving between /demo, /demo/manager and /demo/resident. The pages only select the view.
 */
export default function DemoLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ClientRoot />
      {children}
    </>
  );
}
