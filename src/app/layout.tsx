import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";
import { CITY_CONFIG } from "@/lib/env";

export const metadata: Metadata = {
  title: `CityPulse ${CITY_CONFIG.name}`,
  description: `Report civic problems in ${CITY_CONFIG.name} — potholes, garbage, street lights, water leakage and more.`,
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/85 backdrop-blur dark:border-slate-800 dark:bg-slate-950/85">
          <nav className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
            <Link href="/" className="flex items-center gap-2 font-semibold">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="" className="h-8 w-8 rounded-lg" />
              <span>
                CityPulse
                <span className="ml-1.5 text-sm font-normal text-slate-500">{CITY_CONFIG.name}</span>
              </span>
            </Link>
            <div className="flex items-center gap-1 text-sm">
              <Link href="/map" className="rounded-lg px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800">
                Map
              </Link>
              <Link href="/my-reports" className="rounded-lg px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800">
                My reports
              </Link>
              <Link href="/report" className="btn-primary ml-2">
                Report
              </Link>
            </div>
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
        <footer className="mx-auto max-w-6xl px-4 py-10 text-xs text-slate-500">
          CityPulse — crowd-powered civic problem mapping for {CITY_CONFIG.name}.
        </footer>
      </body>
    </html>
  );
}
