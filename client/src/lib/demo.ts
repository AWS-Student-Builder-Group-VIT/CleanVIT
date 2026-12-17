import { api } from '@/lib/api'
import {
  DEMO_SUPERVISOR_PASSWORD,
  SEED_CLEANERS,
  SEED_STUDENTS,
  SEED_SUPERADMIN,
  SEED_SUPERVISORS,
} from '@/lib/api/seed'

export type DemoRole = 'student' | 'cleaner' | 'supervisor' | 'superadmin'

export const DEMO_STUDENT = SEED_STUDENTS[0]
export const DEMO_CLEANER = SEED_CLEANERS[0]
export const DEMO_SUPERVISOR = SEED_SUPERVISORS[0]
export const DEMO_SUPERADMIN = SEED_SUPERADMIN

// Demo mode only: sign in to a seeded mock account without typing anything.
export function demoLogin(who: DemoRole) {
  if (who === 'student') return api.loginStudent(DEMO_STUDENT.email ?? '', DEMO_STUDENT.name)
  if (who === 'cleaner') return api.loginSupervisor(DEMO_CLEANER.username, DEMO_SUPERVISOR_PASSWORD)
  if (who === 'superadmin') return api.loginSupervisor(DEMO_SUPERADMIN.username, DEMO_SUPERVISOR_PASSWORD)
  return api.loginSupervisor(DEMO_SUPERVISOR.username, DEMO_SUPERVISOR_PASSWORD)
}
