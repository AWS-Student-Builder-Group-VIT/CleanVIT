-- A closed block is hidden everywhere and can't be booked, but its past requests stay in reports.
ALTER TABLE "Block" ADD COLUMN "closedAt" TIMESTAMP(3);
