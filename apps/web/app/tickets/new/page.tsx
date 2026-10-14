import type { ReactElement } from "react";

import { NewTicketForm } from "@/components/new-ticket-form";
import { requirePageActor } from "@/lib/auth/page";

export const dynamic = "force-dynamic";

export default async function NewTicketPage(): Promise<ReactElement> {
  const actor = await requirePageActor();
  if (actor.role !== "developer") {
    return <p className="text-sm">Creating tickets requires the developer role.</p>;
  }
  return (
    <div className="max-w-2xl">
      <h1 className="mb-4 text-xl font-semibold">New ticket</h1>
      <NewTicketForm />
    </div>
  );
}
