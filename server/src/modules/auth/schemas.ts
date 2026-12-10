import { z } from 'zod';

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.unknown()).optional(),
  }),
});

export const googleLoginBodySchema = z.object({
  idToken: z.string().min(1),
  client: z.enum(['web', 'android']),
});

export const googleLoginResponseSchema = z.object({
  user: z.object({
    id: z.string().uuid(),
    role: z.enum(['STUDENT', 'SUPERVISOR', 'ADMIN']),
    name: z.string(),
  }),
  profileStatus: z.enum(['NONE', 'PENDING_APPROVAL', 'VERIFIED', 'REJECTED']),
  token: z.string().optional(),
});

export const staffLoginBodySchema = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
  client: z.enum(['web', 'android']).default('web'),
});

export const staffLoginResponseSchema = z.object({
  user: z.object({
    id: z.string().uuid(),
    role: z.enum(['STUDENT', 'SUPERVISOR', 'ADMIN']),
    name: z.string(),
    mustChangePassword: z.boolean(),
    blockId: z.string().uuid().nullable(),
  }),
  token: z.string().optional(),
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
