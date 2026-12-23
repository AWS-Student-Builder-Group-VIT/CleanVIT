import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import type { HostelProfileProvider, ResolvedProfile } from './types.js';

export interface VtopHostelDetails {
  regNo: string;
  block: string;
  room: string;
}

export type VtopFetcher = (username: string, password: string) => Promise<VtopHostelDetails>;

/**
 * STUB: Real VTOP integration is intentionally not implemented.
 * Replace this function with an authenticated VTOP adapter when approved.
 */
export const stubVtopFetcher: VtopFetcher = async () => {
  throw Errors.notImplemented('VTOP linking provider is not implemented yet');
};

const vtopInputSchema = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
});

export class VtopProfileProvider implements HostelProfileProvider {
  public readonly name = 'VTOP' as const;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly fetcher: VtopFetcher = stubVtopFetcher,
  ) {}

  async resolve(input: unknown): Promise<ResolvedProfile> {
    const parsed = vtopInputSchema.safeParse(input);
    if (!parsed.success) {
      throw Errors.badRequest('INVALID_CREDENTIALS', 'Username and password are required');
    }

    // Keep password strictly in a local parameter, never attach to errors or objects
    const details = await this.fetcher(parsed.data.username, parsed.data.password);

    const room = await this.prisma.room.findFirst({
      where: {
        number: details.room.trim(),
        block: { name: details.block.trim(), closedAt: null },
      },
      select: { id: true },
    });

    if (!room) {
      throw Errors.badRequest(
        'ROOM_NOT_FOUND',
        `No matching room found for block ${details.block} room ${details.room}`,
      );
    }

    return {
      roomId: room.id,
      regNo: details.regNo.trim().toUpperCase(),
      verified: true,
    };
  }
}
