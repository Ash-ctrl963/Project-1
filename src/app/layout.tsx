import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Restaurant Platform",
  description: "Digital ordering and operations platform for restaurants",
};

// Typography note: this design pairs a serif display face (Fraunces) with
// a sans body face (Inter), loaded via next/font/google in production. That
// requires outbound access to Google Fonts at build time; environments
// without it (see README's "Sandbox network note") fall back to the
// system-font stacks defined in tailwind.config.ts, which is what's active
// here. Swapping back in is a two-line change in this file.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans">{children}</body>
    </html>
  );
}
