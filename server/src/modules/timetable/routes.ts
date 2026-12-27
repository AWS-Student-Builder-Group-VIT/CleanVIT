import { asSystem } from '../../lib/rls.js';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireRole } from '../../guards/requireRole.js';
import { Errors } from '../../lib/errors.js';
import { parseVtopTimetable, WEEKDAYS } from './vtopTimetable.js';
import { roomTimetableSummary } from './roomBusy.js';

const timetableEntrySchema = z.object({
  id: z.string(),
  courseCode: z.string(),
  courseTitle: z.string(),
  classType: z.string().nullable(),
  slotCode: z.string(),
  dayOfWeek: z.number().int().min(1).max(5),
  dayLabel: z.string(),
  startMinute: z.number().int(),
  endMinute: z.number().int(),
  venue: z.string().nullable(),
});

const timetableSchema = z.object({
  id: z.string(),
  semester: z.string().nullable(),
  source: z.string(),
  importedAt: z.string(),
  courseCount: z.number().int(),
  sessionCount: z.number().int(),
  entries: z.array(timetableEntrySchema),
});

const editableEntrySchema = z.object({
  courseCode: z.string().trim().min(1).max(30),
  courseTitle: z.string().trim().min(1).max(160),
  classType: z.string().trim().max(80).nullable(),
  slotCode: z.string().trim().min(1).max(20),
  dayOfWeek: z.number().int().min(1).max(5),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
  venue: z.string().trim().max(80).nullable(),
}).refine((entry) => entry.endMinute > entry.startMinute, {
  message: 'A class end time must be after its start time.',
});

const editEntriesBodySchema = z.object({
  entries: z.array(editableEntrySchema).max(300),
}).superRefine(({ entries }, context) => {
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    const key = [entry.courseCode, entry.slotCode, entry.dayOfWeek, entry.startMinute].join(':');
    if (seen.has(key)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['entries', index],
        message: 'The same class slot appears more than once.',
      });
    }
    seen.add(key);
  });
});

const importBodySchema = z.object({
  sourceText: z.string().min(20).max(80_000),
  semester: z.string().trim().max(60).optional(),
});

type TimetableWithEntries = NonNullable<
  Awaited<ReturnType<PrismaClient['studentTimetable']['findUnique']>>
> & {
  entries: Awaited<ReturnType<PrismaClient['timetableEntry']['findMany']>>;
};

function toTimetableDto(timetable: TimetableWithEntries) {
  const entries = timetable.entries.map((entry) => ({
    id: entry.id,
    courseCode: entry.courseCode,
    courseTitle: entry.courseTitle,
    classType: entry.classType,
    slotCode: entry.slotCode,
    dayOfWeek: entry.dayOfWeek,
    dayLabel: WEEKDAYS[entry.dayOfWeek - 1]?.label ?? 'Unknown',
    startMinute: entry.startMinute,
    endMinute: entry.endMinute,
    venue: entry.venue,
  }));
  return {
    id: timetable.id,
    semester: timetable.semester,
    source: timetable.source,
    importedAt: timetable.importedAt.toISOString(),
    courseCount: new Set(entries.map((entry) => entry.courseCode + ':' + entry.courseTitle)).size,
    sessionCount: entries.length,
    entries,
  };
}

export function registerTimetableRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    '/me/timetable',
    {
      schema: {
        tags: ['Student timetable'],
        summary: 'Get the authenticated student timetable',
        response: { 200: timetableSchema.nullable() },
      },
    },
    async (request) => {
      const session = requireRole(request, 'STUDENT');
      const timetable = await prisma.studentTimetable.findUnique({
        where: { userId: session.userId },
        include: {
          entries: { orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }, { courseCode: 'asc' }] },
        },
      });
      return timetable ? toTimetableDto(timetable) : null;
    },
  );

  typedApp.get(
    '/me/room-timetable',
    {
      schema: {
        tags: ['Student timetable'],
        summary: "How many people in the student's room have uploaded a timetable, and their each uploader's class times (no names)",
        response: {
          200: z.object({
            roommates: z.number().int(),
            uploaded: z.number().int(),
            selfUploaded: z.boolean(),
            schedules: z.array(
              z.array(z.object({ dayOfWeek: z.number().int(), startMinute: z.number().int(), endMinute: z.number().int() })),
            ),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'STUDENT');
      // Reads roommates' class times; no names or courses go out.
      return asSystem(() => roomTimetableSummary(prisma, session.userId, session.user.profile?.roomId ?? null));
    },
  );

  typedApp.put(
    '/me/timetable',
    {
      schema: {
        tags: ['Student timetable'],
        summary: 'Import a copied or exported VTOP registered-course timetable',
        body: importBodySchema,
        response: { 200: timetableSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'STUDENT');
      let parsed;
      try {
        parsed = parseVtopTimetable(request.body.sourceText);
      } catch (error) {
        throw Errors.badRequest(
          'INVALID_TIMETABLE',
          error instanceof Error ? error.message : 'Could not read this VTOP timetable.',
        );
      }

      // Never save a partial timetable when a slot code is unknown. Doing so could
      // incorrectly recommend a time when the student actually has a class.
      if (parsed.unknownSlotCodes.length > 0) {
        throw Errors.badRequest('UNKNOWN_SLOT_CODES', parsed.warnings[0] ?? 'The timetable contains unsupported slot codes.');
      }

      const uniqueEntries = new Map<string, (typeof parsed.entries)[number]>();
      for (const entry of parsed.entries) {
        const key = [
          entry.courseCode,
          entry.slotCode,
          entry.dayOfWeek,
          entry.startMinute,
        ].join(':');
        uniqueEntries.set(key, entry);
      }

      const saved = await prisma.$transaction(async (tx) => {
        const timetable = await tx.studentTimetable.upsert({
          where: { userId: session.userId },
          create: {
            userId: session.userId,
            semester: request.body.semester?.trim() || null,
            source: 'VTOP',
          },
          update: {
            semester: request.body.semester?.trim() || null,
            source: 'VTOP',
            importedAt: new Date(),
          },
        });

        await tx.timetableEntry.deleteMany({ where: { timetableId: timetable.id } });
        await tx.timetableEntry.createMany({
          data: [...uniqueEntries.values()].map((entry) => ({
            timetableId: timetable.id,
            courseCode: entry.courseCode,
            courseTitle: entry.courseTitle,
            classType: entry.classType,
            slotCode: entry.slotCode,
            dayOfWeek: entry.dayOfWeek,
            startMinute: entry.startMinute,
            endMinute: entry.endMinute,
            venue: entry.venue,
          })),
        });

        return tx.studentTimetable.findUniqueOrThrow({
          where: { id: timetable.id },
          include: {
            entries: { orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }, { courseCode: 'asc' }] },
          },
        });
      });

      return toTimetableDto(saved);
    },
  );

  typedApp.put(
    '/me/timetable/entries',
    {
      schema: {
        tags: ['Student timetable'],
        summary: 'Save a student-edited list of weekly class slots',
        body: editEntriesBodySchema,
        response: { 200: timetableSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'STUDENT');
      const saved = await prisma.$transaction(async (tx) => {
        const current = await tx.studentTimetable.findUnique({
          where: { userId: session.userId },
        });
        const timetable = current
          ? await tx.studentTimetable.update({
              where: { id: current.id },
              data: {
                source: current.source.includes('VTOP') ? 'VTOP + manual edits' : 'MANUAL',
                importedAt: new Date(),
              },
            })
          : await tx.studentTimetable.create({
              data: { userId: session.userId, source: 'MANUAL' },
            });

        await tx.timetableEntry.deleteMany({ where: { timetableId: timetable.id } });
        if (request.body.entries.length > 0) {
          await tx.timetableEntry.createMany({
            data: request.body.entries.map((entry) => ({
              timetableId: timetable.id,
              courseCode: entry.courseCode,
              courseTitle: entry.courseTitle,
              classType: entry.classType,
              slotCode: entry.slotCode,
              dayOfWeek: entry.dayOfWeek,
              startMinute: entry.startMinute,
              endMinute: entry.endMinute,
              venue: entry.venue,
            })),
          });
        }

        return tx.studentTimetable.findUniqueOrThrow({
          where: { id: timetable.id },
          include: {
            entries: { orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }, { courseCode: 'asc' }] },
          },
        });
      });

      return toTimetableDto(saved);
    },
  );

  typedApp.delete(
    '/me/timetable',
    {
      schema: {
        tags: ['Student timetable'],
        summary: 'Delete the authenticated student timetable',
        response: { 200: z.object({ deleted: z.boolean() }) },
      },
    },
    async (request) => {
      const session = requireRole(request, 'STUDENT');
      await prisma.studentTimetable.deleteMany({ where: { userId: session.userId } });
      return { deleted: true };
    },
  );
}
