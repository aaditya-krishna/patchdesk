import "server-only";

import { redirect } from "next/navigation";

import type { Actor } from "./actor";
import { getActor } from "./session";

/** For pages: redirects anonymous visitors to sign-in. Role checks happen in the page. */
export async function requirePageActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) {
    redirect("/signin");
  }
  return actor;
}
