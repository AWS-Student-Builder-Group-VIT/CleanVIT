-- The floors a housekeeper usually works on. Empty means no floors were set. Only a suggestion for supervisors.
ALTER TABLE "User" ADD COLUMN "minFloor" INTEGER, ADD COLUMN "maxFloor" INTEGER;
