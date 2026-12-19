CREATE TABLE "StudentTimetable" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "semester" TEXT,
    "source" TEXT NOT NULL DEFAULT 'VTOP',
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentTimetable_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TimetableEntry" (
    "id" TEXT NOT NULL,
    "timetableId" TEXT NOT NULL,
    "courseCode" TEXT NOT NULL,
    "courseTitle" TEXT NOT NULL,
    "classType" TEXT,
    "slotCode" TEXT NOT NULL,
    "dayOfWeek" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "venue" TEXT,
    CONSTRAINT "TimetableEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StudentTimetable_userId_key" ON "StudentTimetable"("userId");
CREATE INDEX "TimetableEntry_timetableId_dayOfWeek_startMinute_idx"
    ON "TimetableEntry"("timetableId", "dayOfWeek", "startMinute");
CREATE INDEX "TimetableEntry_timetableId_courseCode_idx"
    ON "TimetableEntry"("timetableId", "courseCode");
CREATE UNIQUE INDEX "TimetableEntry_timetableId_courseCode_slotCode_dayOfWeek_startMinute_key"
    ON "TimetableEntry"("timetableId", "courseCode", "slotCode", "dayOfWeek", "startMinute");

ALTER TABLE "StudentTimetable"
    ADD CONSTRAINT "StudentTimetable_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TimetableEntry"
    ADD CONSTRAINT "TimetableEntry_timetableId_fkey"
    FOREIGN KEY ("timetableId") REFERENCES "StudentTimetable"("id") ON DELETE CASCADE ON UPDATE CASCADE;
