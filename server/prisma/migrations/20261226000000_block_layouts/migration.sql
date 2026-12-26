-- Room type (AC, non-AC...), free text. Empty: not filled in.
ALTER TABLE "Room" ADD COLUMN "type" TEXT;

-- The account the block's button on the sign-in page uses. Kept when the block is renamed,
-- so "A" becoming "MH A" does not lock out supA.
ALTER TABLE "Block" ADD COLUMN "supervisorUsername" TEXT;
UPDATE "Block"
SET "supervisorUsername" = 'sup' || regexp_replace(regexp_replace(name, '[\s-]*block$', '', 'i'), '[^A-Za-z0-9]', '', 'g');

-- Rooms from before floors were stored all say floor 1. Fill in the floor their number shows,
-- which is what Campus setup has displayed until now. A sheet or a layout edit can correct it.
UPDATE "Room"
SET floor = CASE
  WHEN upper(trim(number)) LIKE 'G%' THEN 0
  WHEN length(regexp_replace(number, '\D', '', 'g')) IN (1, 2) THEN 0
  WHEN length(regexp_replace(number, '\D', '', 'g')) BETWEEN 3 AND 6
    THEN left(regexp_replace(number, '\D', '', 'g'), -2)::int
  ELSE floor
END;

-- Requests still open follow their room. Closed ones stay as they were.
UPDATE "Request" q
SET floor = r.floor
FROM "Room" r
WHERE r.id = q."roomId" AND q.status IN ('PENDING', 'ASSIGNED', 'CLEANING_PENDING');
