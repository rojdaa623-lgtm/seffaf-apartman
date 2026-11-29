import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin", "latin-ext"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const description =
  "Apartment dues in a shared Solana vault that no single person can open. Money moves only when a majority of flats approves a receipt-backed proposal; the invoice's e-Arşiv QR code is checked before every vote.";

export const metadata: Metadata = {
  metadataBase: new URL("https://seffaf-apartman.vercel.app"),
  title: {
    default: "Şeffaf Apartman · Transparent apartment dues on Solana",
    template: "%s · Şeffaf Apartman",
  },
  description,
  applicationName: "Şeffaf Apartman",
  openGraph: {
    type: "website",
    siteName: "Şeffaf Apartman",
    title: "Şeffaf Apartman · Transparent apartment dues on Solana",
    description,
    url: "/",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "Şeffaf Apartman · Transparent apartment dues on Solana",
    description,
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
