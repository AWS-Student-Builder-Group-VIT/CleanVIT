-- At most one ACTIVE assignment per request, enforced by the database.
-- First settle any request that already has more than one: every ACTIVE row except the
-- newest is ended as REASSIGNED at the moment the next one started (nothing is invented:
-- the newer assignment really did replace it).
WITH ranked AS (
    SELECT
        "id",
        LEAD("assignedAt") OVER (PARTITION BY "requestId" ORDER BY "assignedAt", "id") AS next_at
    FROM "AssignmentHistory"
    WHERE "status" = 'ACTIVE'
)
UPDATE "AssignmentHistory" h
SET "status" = 'REASSIGNED', "endedAt" = COALESCE(h."endedAt", ranked.next_at)
FROM ranked
WHERE h."id" = ranked."id" AND ranked.next_at IS NOT NULL;

CREATE UNIQUE INDEX "AssignmentHistory_one_active_per_request"
    ON "AssignmentHistory" ("requestId")
    WHERE "status" = 'ACTIVE';
