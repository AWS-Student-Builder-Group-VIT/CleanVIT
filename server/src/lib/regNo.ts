import { Prisma, type PrismaClient } from '@prisma/client';
import { blindIndex, encrypt } from './crypto.js';
import { regNoInName } from './limits.js';
import { asSystem } from './rls.js';

/**
 * Saves the registration number from a student's Google name, if they have a room and no number yet.
 * Returns the number it saved. Never replaces one that is there, and never stops the sign-in: a
 * number another student already has is left for the Superadmin to sort out.
 */
export async function saveRegNoFromName(prisma: PrismaClient, userId: string, name: string): Promise<string | null> {
  const regNo = regNoInName(name);
  if (!regNo) return null;
  try {
    // Students can't write profiles directly; this one field, on their own row, is allowed.
    const { count } = await asSystem(() =>
      prisma.studentProfile.updateMany({
        where: { userId, regNoHash: null },
        data: { regNoEnc: encrypt(regNo), regNoHash: blindIndex(regNo) },
      }),
    );
    return count ? regNo : null;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
}
