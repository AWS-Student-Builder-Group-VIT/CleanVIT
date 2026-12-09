import { api } from '@/lib/api'
import { DEMO_SUPERVISOR_PASSWORD, SEED_STUDENTS, SEED_SUPERVISORS } from '@/lib/api/seed'

export type DemoRole = 'student' | 'supervisor'

export const DEMO_STUDENT = SEED_STUDENTS[0]
export const DEMO_SUPERVISOR = SEED_SUPERVISORS[0]

// Demo mode only: sign in to a seeded mock account without typing anything.
export function demoLogin(who: DemoRole) {
  return who === 'student'
    ? api.loginStudent(DEMO_STUDENT.email ?? '', DEMO_STUDENT.name)
    : api.loginSupervisor(DEMO_SUPERVISOR.username, DEMO_SUPERVISOR_PASSWORD)
}
