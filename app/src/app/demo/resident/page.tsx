import type { Metadata } from "next";

export const metadata: Metadata = { title: "Resident" };

// Only a flat owner's wallet sees this page's content (see components/Dashboard.tsx).
export default function ResidentPage() {
  return null;
}
