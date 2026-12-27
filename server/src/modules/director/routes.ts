import type { FastifyInstance } from 'fastify';
import type { PrismaClient, RequestStatus } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireRole } from '../../guards/requireRole.js';
import { DIRECTOR_ROLES, inHostel, staffBlockWhere } from '../../guards/blockScope.js';
import { analyticsQuerySchema, rangeDays, resolveAnalyticsRange } from '../supervisor/routes.js';

const OPEN: RequestStatus[] = ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'];
const DONE: RequestStatus[] = ['CLEANING_DONE', 'UNCONFIRMED'];
const FAILED: RequestStatus[] = ['COULD_NOT_COMPLETE', 'REPORTED_UNCLEANED'];

const blockRowSchema = z.object({
  blockId: z.string(),
  blockName: z.string(),
  requests: z.number().int(),
  done: z.number().int(),
  open: z.number().int(),
  failed: z.number().int(),
  /** Done as a share of requests that are finished one way or the other (0–100), null if none. */
  doneRate: z.number().nullable(),
  avgRating: z.number().nullable(),
  ratedCount: z.number().int(),
  lowRatings: z.number().int(),
  avgAssignMinutes: z.number().nullable(),
  /** Typical (median) and slowest wait from request to housekeeper assigned. */
  medianAssignMinutes: z.number().nullable(),
  slowestAssignMinutes: z.number().nullable(),
  /** From housekeeper assigned to the student confirming it clean (student-confirmed requests). */
  avgStudentResponseMinutes: z.number().nullable(),
  studentConfirmed: z.number().int(),
  /** Closed without the student ever answering. */
  noStudentReply: z.number().int(),
  supervisors: z.number().int(),
  cleaners: z.number().int(),
  pendingApprovals: z.number().int(),
});

const round1 = (n: number) => Math.round(n * 10) / 10;
const avg = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return round1(s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2);
};
const max = (xs: number[]) => (xs.length ? round1(Math.max(...xs)) : null);

/** The Superadmin's view: every hostel block side by side. */
export function registerDirectorRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    '/director/overview',
    {
      schema: {
        tags: ['Director'],
        summary: 'All hostel blocks (or only MH or LH) compared, for the last days or a from/to range',
        querystring: analyticsQuerySchema,
        response: {
          200: z.object({
            days: z.number().int(),
            totals: blockRowSchema.omit({ blockId: true, blockName: true }),
            blocks: z.array(blockRowSchema),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const range = resolveAnalyticsRange(request.query);
      const { hostel } = request.query;
      const block = hostel ? inHostel(hostel) : undefined;

      const [blocks, rows, staff, approvals] = await Promise.all([
        prisma.block.findMany({ where: block, orderBy: { name: 'asc' }, select: { id: true, name: true, closedAt: true } }),
        prisma.request.findMany({
          where: { ...staffBlockWhere(session, undefined, hostel), createdAt: { gte: range.from, lte: range.to } },
          select: {
            status: true,
            createdAt: true,
            assignedAt: true,
            completedAt: true,
            completedByRole: true,
            rating: true,
            blockId: true,
            room: { select: { blockId: true } },
          },
          take: 50_000,
        }),
        prisma.user.findMany({
          where: { role: { in: ['SUPERVISOR', 'CLEANER'] }, isActive: true, ...(block ? { block } : {}) },
          select: { role: true, blockId: true },
        }),
        prisma.studentProfile.findMany({
          where: { status: 'PENDING_APPROVAL', ...(block ? { room: { block } } : {}) },
          select: { room: { select: { blockId: true } } },
        }),
      ]);

      type Acc = {
        requests: number; done: number; open: number; failed: number; ratings: number[]; assign: number[];
        studentReply: number[]; noReply: number; supervisors: number; cleaners: number; pendingApprovals: number;
      };
      const fresh = (): Acc => ({
        requests: 0, done: 0, open: 0, failed: 0, ratings: [], assign: [], studentReply: [], noReply: 0, supervisors: 0, cleaners: 0, pendingApprovals: 0,
      });
      const byBlock = new Map(blocks.map((b) => [b.id, fresh()]));
      const all = fresh();

      for (const r of rows) {
        const blockId = r.blockId ?? r.room?.blockId;
        for (const acc of [all, blockId ? byBlock.get(blockId) : undefined]) {
          if (!acc) continue;
          acc.requests++;
          if (DONE.includes(r.status)) acc.done++;
          else if (OPEN.includes(r.status)) acc.open++;
          else if (FAILED.includes(r.status)) acc.failed++;
          if (r.rating != null) acc.ratings.push(r.rating);
          if (r.assignedAt) acc.assign.push((r.assignedAt.getTime() - r.createdAt.getTime()) / 60_000);
          if (r.completedByRole === 'STUDENT' && r.assignedAt && r.completedAt) {
            acc.studentReply.push((r.completedAt.getTime() - r.assignedAt.getTime()) / 60_000);
          }
          if (r.status === 'UNCONFIRMED') acc.noReply++;
        }
      }
      for (const u of staff) {
        // Cleaners with no block work everywhere: they count in the totals only.
        const key = u.role === 'SUPERVISOR' ? 'supervisors' : 'cleaners';
        all[key]++;
        const acc = u.blockId ? byBlock.get(u.blockId) : undefined;
        if (acc) acc[key]++;
      }
      for (const p of approvals) {
        all.pendingApprovals++;
        const acc = byBlock.get(p.room.blockId);
        if (acc) acc.pendingApprovals++;
      }

      const summary = (a: Acc) => {
        const finished = a.done + a.failed;
        return {
          requests: a.requests,
          done: a.done,
          open: a.open,
          failed: a.failed,
          doneRate: finished ? Math.round((a.done / finished) * 100) : null,
          avgRating: avg(a.ratings),
          ratedCount: a.ratings.length,
          lowRatings: a.ratings.filter((x) => x <= 2).length,
          avgAssignMinutes: avg(a.assign),
          medianAssignMinutes: median(a.assign),
          slowestAssignMinutes: max(a.assign),
          avgStudentResponseMinutes: avg(a.studentReply),
          studentConfirmed: a.studentReply.length,
          noStudentReply: a.noReply,
          supervisors: a.supervisors,
          cleaners: a.cleaners,
          pendingApprovals: a.pendingApprovals,
        };
      };

      return {
        days: rangeDays(range),
        totals: summary(all),
        // A closed block only shows for dates when it had requests.
        blocks: blocks
          .filter((b) => !b.closedAt || byBlock.get(b.id)!.requests > 0)
          .map((b) => ({ blockId: b.id, blockName: b.name, ...summary(byBlock.get(b.id)!) })),
      };
    },
  );
}
