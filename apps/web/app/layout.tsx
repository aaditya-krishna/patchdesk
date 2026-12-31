import "./globals.css";

import type { Metadata } from "next";
import Link from "next/link";
import type { ReactElement, ReactNode } from "react";

import { FixtureBanner } from "@/components/fixture-banner";
import { isFixtureMode } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "PatchDesk",
  description: "Evidence-backed ticket investigation with developer review",
};

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}): Promise<ReactElement> {
  const fixtureMode = isFixtureMode();
  const actor = await getActor();
  return (
    <html lang="en">
      <body className="min-h-screen">
        {fixtureMode && <FixtureBanner />}
        <header className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
          <nav className="mx-auto flex max-w-5xl items-center gap-6 px-4 py-3">
            <Link href="/tickets" className="font-semibold">
              PatchDesk
            </Link>
            <Link href="/tickets" className="text-sm text-zinc-600 dark:text-zinc-300">
              Inbox
            </Link>
            <Link href="/evals" className="text-sm text-zinc-600 dark:text-zinc-300">
              Evals
            </Link>
            <span className="ml-auto text-sm text-zinc-500" data-testid="actor">
              {actor ? `${actor.login} (${actor.role})` : "Not signed in"}
            </span>
          </nav>
        </header>
        <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
