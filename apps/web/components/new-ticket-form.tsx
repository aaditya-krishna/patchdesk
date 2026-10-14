"use client";

import {
  BODY_MAX,
  ErrorResponseSchema,
  REPORTER_MAX,
  TITLE_MAX,
  TicketResponseSchema,
} from "@patchdesk/shared";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactElement } from "react";

interface FieldError {
  path: string;
  message: string;
}

const INPUT_CLASS =
  "w-full rounded border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900";

export function NewTicketForm(): ReactElement {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldError[]>([]);

  async function submit(form: HTMLFormElement): Promise<void> {
    setSubmitting(true);
    setError(null);
    setFieldErrors([]);
    const data = new FormData(form);
    try {
      const response = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: String(data.get("title") ?? ""),
          body: String(data.get("body") ?? ""),
          reporter: String(data.get("reporter") ?? ""),
        }),
      });
      const json: unknown = await response.json();
      if (!response.ok) {
        const parsed = ErrorResponseSchema.safeParse(json);
        setError(
          parsed.success ? parsed.data.error.message : `Request failed (${response.status})`,
        );
        setFieldErrors(parsed.success ? (parsed.data.error.details ?? []) : []);
        return;
      }
      const { ticket } = TicketResponseSchema.parse(json);
      router.push(`/tickets/${ticket.id}`);
      router.refresh();
    } catch {
      setError("Could not reach the server. Your ticket was not saved.");
    } finally {
      setSubmitting(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void submit(event.currentTarget);
  }

  const errorFor = (field: string): string | undefined =>
    fieldErrors.find((fieldError) => fieldError.path === field)?.message;

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div>
        <label htmlFor="title" className="mb-1 block text-sm font-medium">
          Title
        </label>
        <input id="title" name="title" required maxLength={TITLE_MAX} className={INPUT_CLASS} />
        {errorFor("title") && <p className="mt-1 text-sm text-red-600">{errorFor("title")}</p>}
      </div>
      <div>
        <label htmlFor="body" className="mb-1 block text-sm font-medium">
          Report
        </label>
        <textarea
          id="body"
          name="body"
          required
          rows={10}
          maxLength={BODY_MAX}
          placeholder="What happened, steps to reproduce, expected vs. actual behavior, version"
          className={INPUT_CLASS}
        />
        {errorFor("body") && <p className="mt-1 text-sm text-red-600">{errorFor("body")}</p>}
      </div>
      <div>
        <label htmlFor="reporter" className="mb-1 block text-sm font-medium">
          Reporter <span className="font-normal text-zinc-500">(optional)</span>
        </label>
        <input id="reporter" name="reporter" maxLength={REPORTER_MAX} className={INPUT_CLASS} />
      </div>
      {error && (
        <p role="alert" data-testid="form-error" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={submitting}
        className="rounded bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
      >
        {submitting ? "Creating..." : "Create ticket"}
      </button>
    </form>
  );
}
