import type { Metadata } from "next";
import localFont from "next/font/local";
import { getAppContext } from "@/lib/current-context";
import { AppShell } from "@/components/app-shell";
import "./globals.css";

const inter = localFont({
  src: "../public/fonts/inter.woff2",
  variable: "--font-inter",
  weight: "100 900",
  display: "swap",
});

const interTight = localFont({
  src: "../public/fonts/inter-tight.woff2",
  variable: "--font-inter-tight",
  weight: "100 900",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Pathway · Purchasing & Inventory",
  description:
    "Restaurant purchasing, invoice ingestion, and live data health.",
};

export const dynamic = "force-dynamic";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const ctx = await getAppContext();

  return (
    <html lang="en" className={`${inter.variable} ${interTight.variable}`}>
      <body className="antialiased">
        <AppShell
          persona={ctx.persona}
          business={ctx.business}
          rawCounts={ctx.rawCounts}
          appNow={ctx.appNow}
        >
          {children}
        </AppShell>
      </body>
    </html>
  );
}
