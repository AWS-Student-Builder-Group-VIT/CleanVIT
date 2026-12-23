-- The room the student said is right. When their room changes it no longer matches, so they are asked again.
ALTER TABLE "StudentProfile" ADD COLUMN "confirmedRoomId" TEXT;
