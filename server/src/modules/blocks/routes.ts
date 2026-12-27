import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../../guards/requireAuth.js';
import { Errors } from '../../lib/errors.js';

const blockSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
});

const roomSchema = z.object({
  id: z.string().uuid(),
  blockId: z.string().uuid(),
  number: z.string(),
});

export function registerBlockRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  // Open to everyone: the supervisor sign-in page offers the blocks before anyone is signed in.
  typedApp.get(
    '/blocks/names',
    {
      schema: {
        tags: ['Blocks'],
        summary: 'Names of the open hostel blocks, for the sign-in page, and the username each block button signs in with',
        response: { 200: z.object({ items: z.array(z.string()), usernames: z.record(z.string()) }) },
      },
    },
    async () => {
      const rows = await prisma.block.findMany({
        where: { closedAt: null },
        orderBy: { name: 'asc' },
        select: { name: true, supervisorUsername: true },
      });
      return {
        items: rows.map((b) => b.name),
        usernames: Object.fromEntries(rows.flatMap((b) => (b.supervisorUsername ? [[b.name, b.supervisorUsername]] : []))),
      };
    },
  );

  typedApp.get(
    '/blocks',
    {
      schema: {
        tags: ['Blocks'],
        summary: 'List all hostel blocks',
        response: {
          200: z.object({
            items: z.array(blockSchema),
          }),
        },
      },
    },
    async (request) => {
      requireAuth(request);
      const items = await prisma.block.findMany({
        where: { closedAt: null },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      });
      return { items };
    },
  );

  typedApp.get(
    '/blocks/:id/rooms',
    {
      schema: {
        tags: ['Blocks'],
        summary: 'List rooms of a block',
        params: z.object({ id: z.string().uuid() }),
        response: {
          200: z.object({
            items: z.array(roomSchema),
          }),
        },
      },
    },
    async (request) => {
      requireAuth(request);
      const block = await prisma.block.findUnique({
        where: { id: request.params.id, closedAt: null },
        select: { id: true },
      });
      if (!block) {
        throw Errors.notFound('Block not found');
      }
      const items = await prisma.room.findMany({
        where: { blockId: block.id },
        orderBy: { number: 'asc' },
        select: { id: true, blockId: true, number: true },
      });
      return { items };
    },
  );
}
