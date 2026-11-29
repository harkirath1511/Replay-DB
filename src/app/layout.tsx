import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/navigation/app-shell";

export const metadata: Metadata = {
  title: "ReplayDB — Temporal Database Debugging & Time-Travel Replay",
  description:
    "Your database has a story. Rewind every change, understand every version, and explore another outcome with ReplayDB for PostgreSQL.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
