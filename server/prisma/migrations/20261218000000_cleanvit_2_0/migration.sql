-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'CLEANER';
ALTER TYPE "Role" ADD VALUE 'SUPERADMIN';

-- CreateEnum
CREATE TYPE "ServiceType" AS ENUM ('ROOM_CLEANING', 'DUSTBIN_CLEANING', 'CORRIDOR_CLEANING');

-- AlterEnum
ALTER TYPE "RequestStatus" ADD VALUE 'CLEANING_PENDING';
ALTER TYPE "RequestStatus" ADD VALUE 'REPORTED_UNCLEANED';

-- CreateTable
CREATE TABLE "FloorGroup" (
    "id" TEXT NOT NULL,
    "blockId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "minFloor" INTEGER NOT NULL,
    "maxFloor" INTEGER NOT NULL,
    "maxCapacity" INTEGER NOT NULL DEFAULT 5,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "FloorGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeSlotConfig" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 30,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TimeSlotConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationLog" (
    "id" TEXT NOT NULL,
    "requestId" TEXT,
    "event" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recipientHash" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "NotificationLog_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Room" ADD COLUMN "floor" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "floorGroupId" TEXT;

-- AlterTable
ALTER TABLE "Request" DROP CONSTRAINT "Request_roomId_fkey",
ALTER COLUMN "roomId" DROP NOT NULL,
ADD COLUMN "blockId" TEXT,
ADD COLUMN "serviceType" "ServiceType" NOT NULL DEFAULT 'ROOM_CLEANING',
ADD COLUMN "floor" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "floorGroupId" TEXT,
ADD COLUMN "slotDate" TIMESTAMP(3),
ADD COLUMN "slotStart" TEXT,
ADD COLUMN "slotEnd" TEXT,
ADD COLUMN "assignedCleanerId" TEXT,
ADD COLUMN "assignedById" TEXT,
ADD COLUMN "completedByRole" "Role",
ADD COLUMN "completedById" TEXT,
ADD COLUMN "completedAt" TIMESTAMP(3),
ADD COLUMN "parentRequestId" TEXT;

-- Backfill blockId for existing requests so supervisor block scoping keeps working
UPDATE "Request" r
SET "blockId" = rm."blockId"
FROM "Room" rm
WHERE r."roomId" = rm."id" AND r."blockId" IS NULL;

-- CreateIndex
CREATE INDEX "FloorGroup_blockId_isActive_idx" ON "FloorGroup"("blockId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "FloorGroup_blockId_minFloor_maxFloor_key" ON "FloorGroup"("blockId", "minFloor", "maxFloor");

-- CreateIndex
CREATE UNIQUE INDEX "TimeSlotConfig_startTime_endTime_key" ON "TimeSlotConfig"("startTime", "endTime");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationLog_dedupeKey_key" ON "NotificationLog"("dedupeKey");

-- CreateIndex
CREATE INDEX "NotificationLog_requestId_event_idx" ON "NotificationLog"("requestId", "event");

-- CreateIndex
CREATE INDEX "Request_floorGroupId_slotDate_slotStart_status_idx" ON "Request"("floorGroupId", "slotDate", "slotStart", "status");

-- CreateIndex
CREATE INDEX "Request_assignedCleanerId_status_idx" ON "Request"("assignedCleanerId", "status");

-- AddForeignKey
ALTER TABLE "FloorGroup" ADD CONSTRAINT "FloorGroup_blockId_fkey" FOREIGN KEY ("blockId") REFERENCES "Block"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Room" ADD CONSTRAINT "Room_floorGroupId_fkey" FOREIGN KEY ("floorGroupId") REFERENCES "FloorGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_blockId_fkey" FOREIGN KEY ("blockId") REFERENCES "Block"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_floorGroupId_fkey" FOREIGN KEY ("floorGroupId") REFERENCES "FloorGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_assignedCleanerId_fkey" FOREIGN KEY ("assignedCleanerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_parentRequestId_fkey" FOREIGN KEY ("parentRequestId") REFERENCES "Request"("id") ON DELETE SET NULL ON UPDATE CASCADE;
