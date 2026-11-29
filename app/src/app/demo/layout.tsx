import type { Metadata } from "next";
import ClientRoot from "@/components/ClientRoot";

export const metadata: Metadata = {
  // A layout's own title resets the template for its children, so it is set here again.
  title: { default: "Live demo · Şeffaf Apartman", template: "%s · Şeffaf Apartman" },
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
