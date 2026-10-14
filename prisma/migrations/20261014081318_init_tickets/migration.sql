-- pgvector is needed from M3 (document embeddings). Enabled here so every
-- environment has the extension before any vector column exists.
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('new', 'triaged', 'awaiting_approval', 'in_investigation', 'resolved', 'closed');

-- CreateTable
CREATE TABLE "Ticket" (
    "id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "reporter" VARCHAR(200),
    "status" "TicketStatus" NOT NULL DEFAULT 'new',
    "createdBy" VARCHAR(100) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "triage" JSONB,
    "triageAdapter" VARCHAR(50),
    "triageModel" VARCHAR(100),
    "triagedAt" TIMESTAMPTZ(3),
    "triageError" JSONB,

    CONSTRAINT "Ticket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Ticket_createdAt_idx" ON "Ticket"("createdAt" DESC);

-- CreateIndex
CREATE INDEX "Ticket_status_idx" ON "Ticket"("status");
