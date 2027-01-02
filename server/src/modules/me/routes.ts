import { saveRegNoFromName } from '../../lib/regNo.js';
import { asSystem } from '../../lib/rls.js';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../../guards/requireAuth.js';
import { requireRole } from '../../guards/requireRole.js';
import { decrypt } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';

const blockRefSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
});

const meResponseSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(['STUDENT', 'CLEANER', 'SUPERVISOR', 'ADMIN', 'SUPERADMIN']),
  name: z.string(),
  mustChangePassword: z.boolean(),
  /** False: signs in with Google only, so there is no password to change. */
  hasPassword: z.boolean(),
  block: blockRefSchema.nullable(),
  blocks: z.array(blockRefSchema),
  profile: z
    .object({
      roomId: z.string().uuid(),
      blockId: z.string().uuid(),
      blockName: z.string(),
      roomNumber: z.string(),
      floor: z.number().int(),
      status: z.enum(['PENDING_APPROVAL', 'VERIFIED', 'REJECTED']),
      /** False until the student says these details are right, and again after a room change. */
      confirmed: z.boolean(),
      regNo: z.string().nullable(),
    })
    .nullable(),
});

export function registerMeRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    '/me',
    {
      schema: {
        tags: ['Me'],
        summary: 'Get current authenticated user and profile',
        response: { 200: meResponseSchema },
      },
    },
    async (request) => {
      const session = requireAuth(request);
      const { user } = session;
      // Also here, so students who stay signed in get theirs saved the next time they open the app.
      const savedNow =
        user.role === 'STUDENT' && user.profile && !user.profile.regNoEnc ? await saveRegNoFromName(prisma, user.id, user.name) : null;
      return {
        id: user.id,
        role: user.role,
        name: user.name,
        mustChangePassword: user.mustChangePassword,
        hasPassword: user.hasPassword,
        block:
          user.blockId && user.blockName
            ? { id: user.blockId, name: user.blockName }
            : null,
        blocks: user.blocks,
        profile: user.profile && {
          ...user.profile,
          regNo: user.profile.regNoEnc ? decrypt(user.profile.regNoEnc) : savedNow,
        },
      };
    },
  );

  typedApp.post(
    '/me/profile/confirm',
    {
      schema: {
        tags: ['Me'],
        summary: 'The student says the details filled in for them are right',
        body: z.object({ roomId: z.string().uuid() }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const session = requireRole(request, 'STUDENT');
      const { roomId } = request.body;
      // Only the room they were shown: the office may have moved them in the meantime.
      // Students can't write profiles directly; this one field, on their own row, is allowed.
      const { count } = await asSystem(() =>
        prisma.studentProfile.updateMany({
          where: { userId: session.userId, roomId, status: 'VERIFIED' },
          data: { confirmedRoomId: roomId },
        }),
      );
      if (!count) throw Errors.conflict('DETAILS_CHANGED', 'Your details have changed. Open the app again to see them.');
      return reply.status(204).send(null);
    },
  );

  typedApp.put(
    '/me/language',
    {
      schema: {
        tags: ['Me'],
        summary: 'Save the app language',
        body: z.object({ language: z.enum(['en', 'hi', 'ta']) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const session = requireAuth(request);
      await prisma.user.update({
        where: { id: session.userId },
        data: { language: request.body.language },
      });
      return reply.status(204).send(null);
    },
  );
}
