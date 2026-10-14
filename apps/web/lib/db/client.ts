import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "./generated/prisma/client";

const globalForPrisma = globalThis as unknown as { patchdeskPrisma?: PrismaClient };

function createClient(): PrismaClient {
  const connectionString = process.env["DATABASE_URL"];
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/** Returns the shared Prisma client, created on first use (reused across dev hot reloads). */
export function getDb(): PrismaClient {
  globalForPrisma.patchdeskPrisma ??= createClient();
  return globalForPrisma.patchdeskPrisma;
}

/** Closes the shared client. Used by scripts and tests. */
export async function disconnectDb(): Promise<void> {
  if (globalForPrisma.patchdeskPrisma) {
    await globalForPrisma.patchdeskPrisma.$disconnect();
    globalForPrisma.patchdeskPrisma = undefined;
  }
}
