import type { Metadata } from "next";

export const metadata: Metadata = { title: "Manager · Şeffaf Apartman" };

// Only the building manager's wallet sees this page's content (see components/Dashboard.tsx).
export default function ManagerPage() {
  return null;
}
