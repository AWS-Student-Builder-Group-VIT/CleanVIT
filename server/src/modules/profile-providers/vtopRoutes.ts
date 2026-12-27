import { asSystem } from '../../lib/rls.js';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { requireRole } from '../../guards/requireRole.js';
import { blindIndex, decrypt, encrypt } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { VtopProfileProvider, type VtopFetcher } from './vtopProvider.js';

const linkVtopBodySchema = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
});

const linkVtopResponseSchema = z.object({
  roomId: z.string().uuid(),
  blockId: z.string().uuid(),
  blockName: z.string(),
  roomNumber: z.string(),
  status: z.enum(['PENDING_APPROVAL', 'VERIFIED', 'REJECTED']),
  source: z.literal('VTOP'),
});

class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  allow(key: string, max: number, windowMs: number): boolean {
    const now = Date.now();
    const cutoff = now - windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length >= max) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    return true;
  }
}

export function registerVtopRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  vtopFetcher?: VtopFetcher,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();
  const provider = new VtopProfileProvider(prisma, vtopFetcher);
  const perUserLimiter = new SlidingWindowLimiter();
  const globalLimiter = new SlidingWindowLimiter();

  typedApp.post(
    '/me/link-vtop',
    {
      // Disable request logging on this route so credentials are never logged
      logLevel: 'silent',
      schema: {
        tags: ['Me'],
        summary: 'Link student hostel profile via VTOP (behind FEATURE_VTOP_LINK)',
        body: linkVtopBodySchema,
        response: { 200: linkVtopResponseSchema },
      },
    },
    async (request) => {
      const env = getEnv();
      if (!env.FEATURE_VTOP_LINK) {
        throw Errors.notFound();
      }

      const session = requireRole(request, 'STUDENT');

      if (!globalLimiter.allow('global', 20, 60 * 1000)) {
        throw Errors.tooManyRequests('Global VTOP rate limit exceeded');
      }
      if (!perUserLimiter.allow(session.userId, 3, 60 * 60 * 1000)) {
        throw Errors.tooManyRequests('Too many VTOP link attempts; try again later');
      }

      const resolved = await provider.resolve(
        { username: request.body.username, password: request.body.password },
      );

      if (env.EMAIL_CONTAINS_REGNO && resolved.regNo) {
        const userRecord = await prisma.user.findUnique({
          where: { id: session.userId },
          select: { emailEnc: true },
        });
        if (!userRecord?.emailEnc) {
          throw Errors.forbidden('REGNO_EMAIL_MISMATCH', 'Email not available for regNo check');
        }
        const email = decrypt(userRecord.emailEnc);
        const localPart = email.split('@')[0]?.toLowerCase() ?? '';
        if (!localPart.includes(resolved.regNo.toLowerCase())) {
          throw Errors.forbidden(
            'REGNO_EMAIL_MISMATCH',
            'Registration number does not match your VIT email',
          );
        }
      }

      const saved = await asSystem(() => prisma.studentProfile.upsert({
        where: { userId: session.userId },
        create: {
          userId: session.userId,
          roomId: resolved.roomId,
          regNoEnc: resolved.regNo ? encrypt(resolved.regNo) : null,
          regNoHash: resolved.regNo ? blindIndex(resolved.regNo) : null,
          status: 'VERIFIED',
          source: 'VTOP',
        },
        update: {
          roomId: resolved.roomId,
          regNoEnc: resolved.regNo ? encrypt(resolved.regNo) : null,
          regNoHash: resolved.regNo ? blindIndex(resolved.regNo) : null,
          status: 'VERIFIED',
          source: 'VTOP',
          decidedBy: null,
        },
        include: {
          room: { include: { block: { select: { name: true } } } },
        },
      }));

      return {
        roomId: saved.roomId,
        blockId: saved.room.blockId,
        blockName: saved.room.block.name,
        roomNumber: saved.room.number,
        status: saved.status,
        source: 'VTOP' as const,
      };
    },
  );
}
