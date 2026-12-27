import type { Prisma, PrismaClient } from '@prisma/client';
import { Errors } from '../../lib/errors.js';
import { EXPIRED_REASON } from '../requests/stateMachine.js';

/** Why requests that were still open are closed. */
export const YEAR_END_REASON = 'The hostel year ended.';

export interface YearEndCounts {
  students: number;
  /** Still open, so they get cancelled. */
  openRequests: number;
  /** Made by the students being removed. They stay, without the student. */
  requests: number;
  /** When the first of those was made, for the Excel of the year. */
  since: Date | null;
}

export async function yearEndCounts(db: PrismaClient | Prisma.TransactionClient): Promise<YearEndCounts> {
  const [students, openRequests, made] = await Promise.all([
    db.user.count({ where: { role: 'STUDENT' } }),
    db.request.count({ where: { status: { in: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'] } } }),
    db.request.aggregate({ where: { createdById: { not: null } }, _count: true, _min: { createdAt: true } }),
  ]);
  return { students, openRequests, requests: made._count, since: made._min.createdAt };
}

/**
 * Removes every student and everything that says who they were. Blocks, rooms, beds, booking groups,
 * supervisors and cleaning staff are not touched. Past requests stay for the reports, but without the
 * student and without anything a person typed. All of it happens, or none of it.
 *
 * `expected` is the number of students the Superadmin was shown and typed.
 */
export async function endYear(prisma: PrismaClient, actorId: string, expected: number): Promise<YearEndCounts> {
  return prisma.$transaction(
    async (tx) => {
      // Nobody can sign up, be imported or make a request until this is over.
      await tx.$executeRaw`LOCK TABLE "User", "Request" IN SHARE ROW EXCLUSIVE MODE`;
      const counts = await yearEndCounts(tx);
      if (counts.students !== expected) {
        throw Errors.conflict('STUDENTS_CHANGED', `There are ${counts.students} students now, not ${expected}. Nothing was removed. Check the numbers and try again.`);
      }
      if (counts.students === 0) throw Errors.badRequest('NO_STUDENTS', 'There are no students to remove');

      // Open requests: nobody is left to clean for.
      await tx.$executeRaw`
        INSERT INTO "RequestEvent" ("id", "requestId", "actorId", "fromStatus", "toStatus", "at", "meta")
        SELECT gen_random_uuid()::text, id, ${actorId}, status, 'CANCELLED', (now() AT TIME ZONE 'UTC'), '{"yearEnd": true}'::jsonb
        FROM "Request" WHERE status IN ('PENDING', 'ASSIGNED', 'CLEANING_PENDING')`;
      await tx.$executeRaw`
        UPDATE "AssignmentHistory" h SET status = 'CANCELLED', "endedAt" = (now() AT TIME ZONE 'UTC')
        FROM "Request" r WHERE r.id = h."requestId" AND h.status = 'ACTIVE' AND r.status IN ('PENDING', 'ASSIGNED', 'CLEANING_PENDING')`;
      await tx.$executeRaw`
        UPDATE "Request" SET status = 'CANCELLED', "closedAt" = (now() AT TIME ZONE 'UTC'), "closeReason" = ${YEAR_END_REASON}, "completedByRole" = 'SUPERADMIN'
        WHERE status IN ('PENDING', 'ASSIGNED', 'CLEANING_PENDING')`;

      // Past requests: no student, and nothing typed by anyone, as it can name people. The first line of
      // a note is written by the app ("Cleaning: Full room, Washroom | free until ..."), so what was
      // cleaned stays for the reports.
      await tx.$executeRaw`
        UPDATE "Request" r SET
          "completedById" = CASE WHEN EXISTS (SELECT 1 FROM "User" u WHERE u.id = r."completedById" AND u.role = 'STUDENT') THEN NULL ELSE r."completedById" END,
          "createdById" = NULL,
          "note" = CASE WHEN r."note" LIKE 'Cleaning: %' THEN split_part(split_part(r."note", chr(10), 1), ' | ', 1) END,
          "assignedNote" = NULL,
          "closeReason" = CASE WHEN r."closeReason" IN (${EXPIRED_REASON}, ${YEAR_END_REASON}) THEN r."closeReason" END,
          "preferredTime" = NULL,
          "backupSlotDate" = NULL, "backupSlotStart" = NULL, "backupSlotEnd" = NULL, "doneCheckAt" = NULL
        WHERE r."createdById" IS NOT NULL`;
      await tx.$executeRaw`
        UPDATE "RequestEvent" e SET
          "actorId" = CASE WHEN u.id IS NULL THEN e."actorId" END,
          "meta" = CASE WHEN jsonb_typeof(e."meta") = 'object' THEN e."meta" - 'reason' - 'note' ELSE e."meta" END
        FROM "RequestEvent" x LEFT JOIN "User" u ON u.id = x."actorId" AND u.role = 'STUDENT'
        WHERE x.id = e.id AND (u.id IS NOT NULL OR (jsonb_typeof(x."meta") = 'object' AND x."meta" ?| ARRAY['reason', 'note']))`;
      await tx.feedback.deleteMany();

      // Activity keeps what was done and by whom, not to which student.
      await tx.$executeRaw`UPDATE "AuditLog" a SET "target" = NULL, "meta" = NULL FROM "User" u WHERE u.id = a."target" AND u.role = 'STUDENT'`;
      // These include students who were deleted one by one earlier.
      await tx.$executeRaw`UPDATE "AuditLog" SET "target" = NULL, "meta" = NULL WHERE starts_with("action", 'STUDENT_')`;
      await tx.$executeRaw`UPDATE "AuditLog" a SET "actorId" = NULL FROM "User" u WHERE u.id = a."actorId" AND u.role = 'STUDENT'`;

      const student = { user: { role: 'STUDENT' as const } };
      await tx.session.deleteMany({ where: student });
      await tx.pushSubscription.deleteMany({ where: student });
      await tx.roomChangeRequest.deleteMany({ where: student });
      await tx.studentTimetable.deleteMany({ where: student });
      await tx.studentProfile.deleteMany();
      await tx.user.deleteMany({ where: { role: 'STUDENT' } });
      // Emails are kept there only as a code, but it is still theirs.
      await tx.$executeRaw`DELETE FROM "NotificationLog" n WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u."emailHash" = n."recipientHash")`;

      await tx.auditLog.create({ data: { actorId, action: 'YEAR_END', meta: { count: counts.students, requests: counts.requests, cancelled: counts.openRequests } } });
      return counts;
    },
    // The server stops any call after 30 seconds, so give up cleanly before that.
    { timeout: 25_000, maxWait: 4_000 },
  );
}
