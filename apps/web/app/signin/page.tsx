import { redirect } from "next/navigation";
import type { ReactElement } from "react";

import { isFixtureMode } from "@/lib/auth/actor";
import { signIn } from "@/lib/auth/config";
import { isGitHubAuthConfigured } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default function SignInPage(): ReactElement {
  if (isFixtureMode()) {
    redirect("/tickets");
  }
  if (!isGitHubAuthConfigured()) {
    return (
      <div className="max-w-xl space-y-2 text-sm">
        <h1 className="text-xl font-semibold">Sign-in is not configured</h1>
        <p>
          Set AUTH_SECRET, AUTH_GITHUB_ID, AUTH_GITHUB_SECRET and PATCHDESK_DEVELOPER_LOGINS, or set
          PATCHDESK_FIXTURE_MODE=true for local development.
        </p>
      </div>
    );
  }
  async function signInWithGitHub(): Promise<void> {
    "use server";
    await signIn("github", { redirectTo: "/tickets" });
  }
  return (
    <form action={signInWithGitHub} className="max-w-sm space-y-3">
      <h1 className="text-xl font-semibold">Sign in</h1>
      <button
        type="submit"
        className="rounded bg-zinc-900 px-4 py-2 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
      >
        Sign in with GitHub
      </button>
    </form>
  );
}
