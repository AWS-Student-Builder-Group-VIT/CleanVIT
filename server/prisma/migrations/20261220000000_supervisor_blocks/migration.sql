-- Add multi-block assignment join table for supervisors/vendors
CREATE TABLE "SupervisorBlock" (
    "userId" TEXT NOT NULL,
    "blockId" TEXT NOT NULL,

    CONSTRAINT "SupervisorBlock_pkey" PRIMARY KEY ("userId","blockId")
);

CREATE INDEX "SupervisorBlock_blockId_idx" ON "SupervisorBlock"("blockId");

ALTER TABLE "SupervisorBlock" ADD CONSTRAINT "SupervisorBlock_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupervisorBlock" ADD CONSTRAINT "SupervisorBlock_blockId_fkey" FOREIGN KEY ("blockId") REFERENCES "Block"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill existing primary blockId assignments for supervisors
INSERT INTO "SupervisorBlock" ("userId", "blockId")
SELECT "id", "blockId" FROM "User"
WHERE "role" = 'SUPERVISOR' AND "blockId" IS NOT NULL
ON CONFLICT DO NOTHING;
