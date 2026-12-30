import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../../guards/requireAuth.js';
import { Errors } from '../../lib/errors.js';
import { requestIdParamSchema } from '../requests/schemas.js';
import type { Notifier } from '../notifications/notifier.js';
import { classifySentiment } from './sentiment.js';

/** How many messages one student may send about one request. */
const STUDENT_FEEDBACK_LIMIT = 2;

const feedbackBodySchema = z.object({
  body: z.string().trim().min(1).max(1000).refine(
    (body) => !/\b(?:[a-z][a-z\d+.-]{1,20}:\/\/\S+|www\.\S+|(?<![@\w])(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,}(?:\/[^\s]*)?)/i.test(body),
    "Links aren't allowed in feedback messages.",
  ),
});

const feedbackItemSchema = z.object({
  id: z.string().uuid(),
  requestId: z.string().uuid(),
  authorId: z.string().uuid(),
  authorRole: z.enum(['STUDENT', 'CLEANER', 'SUPERVISOR', 'ADMIN', 'SUPERADMIN']),
  body: z.string(),
  /** Only present for supervisor-side viewers. Students never receive it. */
  sentiment: z.enum(['GOOD', 'BAD']).nullable().optional(),
  createdAt: z.date(),
});

/** Strips the automatic review mark unless the viewer is on the supervisor side. */
function forViewer<T extends { sentiment?: unknown }>(item: T, role: string): T {
  if (role !== 'STUDENT') return item;
  const shown = { ...item };
  delete shown.sentiment;
  return shown;
}

type SessionUser = NonNullable<FastifyRequest['session']>['user'];

async function resolveAuthorizedRequest(
  prisma: PrismaClient,
  requestId: string,
  user: SessionUser,
) {
  const req = await prisma.request.findUnique({
    where: { id: requestId },
    include: { room: { select: { blockId: true } } },
  });
  if (!req) {
    throw Errors.notFound('Request not found');
  }

  if (user.role === 'STUDENT') {
    if (!user.profile || user.profile.status !== 'VERIFIED' || req.roomId !== user.profile.roomId || !req.createdById) {
      throw Errors.notFound('Request not found');
    }
    return req;
  }

  // The Superadmin can read and write on any block's request.
  if (user.role === 'SUPERADMIN' || user.role === 'ADMIN') {
    return req;
  }

  if (user.role === 'SUPERVISOR') {
    const reqBlockId = req.blockId ?? req.room?.blockId;
    if (!user.blockId || reqBlockId !== user.blockId) {
      throw Errors.notFound('Request not found');
    }
    return req;
  }

  throw Errors.notFound('Request not found');
}

export function registerFeedbackRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  notifier: Notifier,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.post(
    '/requests/:id/feedback',
    {
      schema: {
        tags: ['Feedback'],
        summary: 'Add feedback message on a cleaning request',
        params: requestIdParamSchema,
        body: feedbackBodySchema,
        response: { 201: feedbackItemSchema },
      },
    },
    async (request, reply) => {
      const session = requireAuth(request);
      const reqRecord = await resolveAuthorizedRequest(prisma, request.params.id, session.user);

      // Students give feedback on a finished cleaning only; staff can message at any stage.
      if (session.user.role === 'STUDENT' && reqRecord.status !== 'CLEANING_DONE') {
        throw Errors.conflict('FEEDBACK_NOT_ALLOWED', 'You can send feedback only after the cleaning is done.');
      }

      const data = {
        requestId: reqRecord.id,
        authorId: session.userId,
        authorRole: session.user.role,
        body: request.body.body,
        sentiment: session.user.role === 'STUDENT' ? classifySentiment(request.body.body) : null,
      };
      const created =
        session.user.role === 'STUDENT'
          ? await prisma.$transaction(async (tx) => {
              // Lock per student and request, so two sends at once can't both pass the count.
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${reqRecord.id}:${session.userId}`}))`;
              const sent = await tx.feedback.count({ where: { requestId: reqRecord.id, authorId: session.userId } });
              if (sent >= STUDENT_FEEDBACK_LIMIT) throw Errors.conflict('FEEDBACK_LIMIT', 'Feedback limit reached (2/2).');
              return tx.feedback.create({ data });
            })
          : await prisma.feedback.create({ data });

      await notifier.notify('feedback', {
        requestId: reqRecord.id,
        roomId: reqRecord.roomId,
        blockId: reqRecord.blockId ?? reqRecord.room?.blockId,
        fromRole: session.user.role,
      });

      return reply.status(201).send(forViewer(created, session.user.role));
    },
  );

  typedApp.get(
    '/requests/:id/feedback',
    {
      schema: {
        tags: ['Feedback'],
        summary: 'List feedback messages for a cleaning request (oldest first)',
        params: requestIdParamSchema,
        response: {
          200: z.object({
            items: z.array(feedbackItemSchema),
          }),
        },
      },
    },
    async (request) => {
      const session = requireAuth(request);
      const reqRecord = await resolveAuthorizedRequest(prisma, request.params.id, session.user);

      const items = await prisma.feedback.findMany({
        where: { requestId: reqRecord.id },
        orderBy: { createdAt: 'asc' },
      });

      return { items: items.map((i) => forViewer(i, session.user.role)) };
    },
  );
}
