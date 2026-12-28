-- CreateEnum
CREATE TYPE "RunState" AS ENUM ('queued', 'running', 'needs_information', 'failed', 'review_required', 'draft_pr_created');

-- CreateEnum
CREATE TYPE "TestOutcome" AS ENUM ('passed', 'failed', 'not_run');

-- CreateEnum
CREATE TYPE "StepStatus" AS ENUM ('running', 'succeeded', 'failed', 'skipped');

-- CreateTable
CREATE TABLE "Approval" (
    "id" UUID NOT NULL,
    "ticketId" UUID NOT NULL,
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "approvedBy" VARCHAR(100) NOT NULL,
    "note" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentRun" (
    "id" UUID NOT NULL,
    "ticketId" UUID NOT NULL,
    "approvalId" UUID NOT NULL,
    "state" "RunState" NOT NULL DEFAULT 'queued',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 2,
    "leaseOwner" VARCHAR(100),
    "leaseExpiresAt" TIMESTAMPTZ(3),
    "heartbeatAt" TIMESTAMPTZ(3),
    "queuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "runner" VARCHAR(100),
    "modelIds" JSONB,
    "targetRepo" VARCHAR(300),
    "targetCommitSha" VARCHAR(64),
    "branchName" VARCHAR(200),
    "contextRecipeVersion" VARCHAR(50),
    "retrievedSourceIds" JSONB,
    "errors" JSONB,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "costUsd" DOUBLE PRECISION,
    "summary" TEXT,
    "prUrl" VARCHAR(500),
    "prNumber" INTEGER,

    CONSTRAINT "AgentRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RunStep" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "status" "StepStatus" NOT NULL,
    "outcome" "TestOutcome",
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3),
    "detail" JSONB,

    CONSTRAINT "RunStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatchArtifact" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "kind" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "contentType" VARCHAR(100) NOT NULL,
    "content" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PatchArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Approval_ticketId_idempotencyKey_key" ON "Approval"("ticketId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "AgentRun_approvalId_key" ON "AgentRun"("approvalId");

-- CreateIndex
CREATE INDEX "AgentRun_state_queuedAt_idx" ON "AgentRun"("state", "queuedAt");

-- CreateIndex
CREATE INDEX "AgentRun_ticketId_idx" ON "AgentRun"("ticketId");

-- CreateIndex
CREATE UNIQUE INDEX "RunStep_runId_key_key" ON "RunStep"("runId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "PatchArtifact_runId_kind_name_key" ON "PatchArtifact"("runId", "kind", "name");

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "Approval"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunStep" ADD CONSTRAINT "RunStep_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatchArtifact" ADD CONSTRAINT "PatchArtifact_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
