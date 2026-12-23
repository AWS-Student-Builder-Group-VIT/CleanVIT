import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import type { HostelProfileProvider, ResolvedProfile } from './types.js';

const manualInputSchema = z.object({
  roomId: z.string().uuid(),
});

export class ManualProfileProvider implements HostelProfileProvider {
  public readonly name = 'MANUAL' as const;

  constructor(private readonly prisma: PrismaClient) {}

  async resolve(input: unknown): Promise<ResolvedProfile> {
    const parsed = manualInputSchema.safeParse(input);
    if (!parsed.success) {
      throw Errors.badRequest('INVALID_ROOM', 'Invalid roomId');
    }

    const room = await this.prisma.room.findFirst({
      where: { id: parsed.data.roomId, block: { closedAt: null } },
      select: { id: true },
    });
    if (!room) {
      throw Errors.notFound('Room not found');
    }

    const env = getEnv();
    return {
      roomId: room.id,
      verified: env.AUTO_APPROVE_MANUAL_PROFILES,
    };
  }
}
