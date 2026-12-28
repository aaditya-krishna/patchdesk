"use client";

import { ApproveResponseSchema, ErrorResponseSchema } from "@patchdesk/shared";
import { useRouter } from "next/navigation";
import { useState, type ReactElement } from "react";

/**
 * Approves a patch investigation. One Idempotency-Key is generated per page
 * visit and reused for every click and retry, so the server returns the same
 * run however many times the request arrives. Disabling the button is only
 * a convenience; the database constraint is the real protection.
 */
export function ApproveButton({ ticketId }: { ticketId: string }): ReactElement {
  const router = useRouter();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function approve(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/tickets/${ticketId}/approvals`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({}),
      });
      const json: unknown = await response.json();
      if (!response.ok) {
        const parsed = ErrorResponseSchema.safeParse(json);
        setError(
          parsed.success ? parsed.data.error.message : `Request failed (${response.status})`,
        );
        return;
      }
      ApproveResponseSchema.parse(json);
      router.refresh();
    } catch {
      setError("Could not reach the server. Nothing was approved; you can retry safely.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        data-testid="approve-button"
        onClick={() => void approve()}
        disabled={pending}
        className="rounded bg-emerald-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {pending ? "Approving..." : "Approve patch investigation"}
      </button>
      <p className="text-xs text-zinc-500">
        Starts one isolated investigation run. PatchDesk can open a draft pull request; it never
        merges.
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
