-- Past requests outlive the student who made them: the year-end step clears this column.
ALTER TABLE "Request" ALTER COLUMN "createdById" DROP NOT NULL;

-- Removing an account makes the database look for anything still pointing at it. Without these it
-- reads whole tables once per student, which takes minutes for a full hostel.
CREATE INDEX "Request_createdById_idx" ON "Request"("createdById");
CREATE INDEX "Request_assignedById_idx" ON "Request"("assignedById");
CREATE INDEX "Session_userId_idx" ON "Session"("userId");
CREATE INDEX "RoomChangeRequest_userId_idx" ON "RoomChangeRequest"("userId");
