-- How many students a room can hold. Empty means nobody has filled it in yet, so no limit.
ALTER TABLE "Room" ADD COLUMN "beds" INTEGER;
