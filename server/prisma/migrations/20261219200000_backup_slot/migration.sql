-- A request can hold a second (backup) slot the next day, released once today's cleaning is confirmed.
ALTER TABLE "Request" ADD COLUMN "backupSlotDate" TIMESTAMP(3),
ADD COLUMN "backupSlotStart" TEXT,
ADD COLUMN "backupSlotEnd" TEXT,
ADD COLUMN "doneCheckAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Request_floorGroupId_backupSlotDate_backupSlotStart_status_idx" ON "Request"("floorGroupId", "backupSlotDate", "backupSlotStart", "status");
