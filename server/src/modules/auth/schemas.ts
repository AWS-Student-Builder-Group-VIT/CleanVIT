import { z } from 'zod';

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.unknown()).optional(),
  }),
});

export const roleEnum = z.enum(['STUDENT', 'CLEANER', 'SUPERVISOR', 'ADMIN', 'SUPERADMIN']);

export const googleLoginBodySchema = z.object({
  idToken: z.string().min(1),
  client: z.enum(['web', 'android']),
});

export const linkGoogleBodySchema = z.object({
  idToken: z.string().min(1),
  password: z.string().min(1).max(200),
});

export const ownGoogleResponseSchema = z.object({ email: z.string().nullable() });

export const googleLoginResponseSchema = z.object({
  user: z.object({
    id: z.string().uuid(),
    role: roleEnum,
    name: z.string(),
  }),
  profileStatus: z.enum(['NONE', 'PENDING_APPROVAL', 'VERIFIED', 'REJECTED']),
  token: z.string().optional(),
});

export const staffLoginBodySchema = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
  /**
   * Which sign-in page was used. 'director' takes only Superadmin (SUPERADMIN/ADMIN) accounts;
   * 'staff' takes only supervisors and cleaners. Left out (older app versions): any staff account.
   */
  portal: z.enum(['staff', 'director']).optional(),
});

export const staffLoginResponseSchema = z.object({
  user: z.object({
    id: z.string().uuid(),
    role: roleEnum,
    name: z.string(),
    mustChangePassword: z.boolean(),
    blockId: z.string().uuid().nullable(),
  }),
});

export const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10).max(200),
});

export const devLoginBodySchema = z.object({
  email: z.string().email(),
});

export const okResponseSchema = z.object({
  ok: z.boolean(),
});
