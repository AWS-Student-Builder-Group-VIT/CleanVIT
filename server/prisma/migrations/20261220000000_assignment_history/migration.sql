-- CreateEnum
CREATE TYPE "AssignmentStatus" AS ENUM ('ACTIVE', 'REASSIGNED', 'COMPLETED', 'CANCELLED', 'FAILED');

-- CreateTable
CREATE TABLE "AssignmentHistory" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "workerKey" TEXT NOT NULL,
    "workerName" TEXT NOT NULL,
    "workerEmpId" TEXT,
    "cleanerId" TEXT,
    "assignedById" TEXT,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "status" "AssignmentStatus" NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "AssignmentHistory_pkey" PRIMARY KEY ("id")
);

-- Backfill existing assigned requests without fabricating past reassignments
INSERT INTO "AssignmentHistory" ("id", "requestId", "workerKey", "workerName", "workerEmpId", "cleanerId", "assignedById", "assignedAt", "endedAt", "status")
SELECT
    gen_random_uuid()::text,
    r."id",
    COALESCE(NULLIF(TRIM(r."workerEmpId"), ''), NULLIF(TRIM(r."workerName"), ''), r."assignedCleanerId", 'unknown'),
    COALESCE(NULLIF(TRIM(r."workerName"), ''), u."name", 'Assigned Housekeeper'),
    NULLIF(TRIM(r."workerEmpId"), ''),
    r."assignedCleanerId",
    r."assignedById",
    COALESCE(r."assignedAt", r."createdAt"),
    r."closedAt",
    CASE
        WHEN r."status" IN ('CLEANING_DONE', 'UNCONFIRMED') THEN 'COMPLETED'::"AssignmentStatus"
        WHEN r."status" = 'CANCELLED' THEN 'CANCELLED'::"AssignmentStatus"
        WHEN r."status" IN ('COULD_NOT_COMPLETE', 'REPORTED_UNCLEANED') THEN 'FAILED'::"AssignmentStatus"
        ELSE 'ACTIVE'::"AssignmentStatus"
    END
FROM "Request" r
LEFT JOIN "User" u ON u."id" = r."assignedCleanerId"
WHERE r."assignedAt" IS NOT NULL
  AND (r."workerName" IS NOT NULL OR r."workerEmpId" IS NOT NULL OR r."assignedCleanerId" IS NOT NULL);

-- CreateIndex
CREATE INDEX "AssignmentHistory_requestId_assignedAt_idx" ON "AssignmentHistory"("requestId", "assignedAt");

-- CreateIndex
CREATE INDEX "AssignmentHistory_workerKey_assignedAt_idx" ON "AssignmentHistory"("workerKey", "assignedAt");

-- AddForeignKey
ALTER TABLE "AssignmentHistory" ADD CONSTRAINT "AssignmentHistory_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;
