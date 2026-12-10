import type { Block, Student } from '@/lib/types'

// Demo data for the in-browser mock API only. The real backend uses Yash's seed script
// and stores bcrypt hashes, never plain passwords.

export const SEED_BLOCKS: Block[] = [
  { id: 'A', name: 'A-block' },
  { id: 'B', name: 'B-block' },
  { id: 'C', name: 'C-block' },
  { id: 'D', name: 'D-block' },
  { id: 'G', name: 'G-block' },
  { id: 'J', name: 'J-block' },
  { id: 'M', name: 'M-block' },
  { id: 'Q', name: 'Q-block' },
  { id: 'R', name: 'R-block' },
  { id: 'T', name: 'T-block' },
]

export const DEMO_SUPERVISOR_PASSWORD = 'clean123'

export const SEED_SUPERVISORS = SEED_BLOCKS.map((b) => ({
  id: `sup-${b.id.toLowerCase()}`,
  username: `sup${b.id}`, // same as the real database: supA, supB …
  name: `${b.name} supervisor`,
  blockId: b.id,
  password: DEMO_SUPERVISOR_PASSWORD,
}))

export const SEED_STUDENTS: Student[] = [
  { id: 'stu-priya', name: 'Priya Kumar', email: 'priya.kumar2022@vitstudent.ac.in', blockId: 'A', roomNo: '418', profileStatus: 'VERIFIED' },
  { id: 'stu-arjun', name: 'Arjun Mehta', email: 'arjun.mehta2023@vitstudent.ac.in', blockId: 'A', roomNo: '105', profileStatus: 'VERIFIED' },
  { id: 'stu-sneha', name: 'Sneha Rao', email: 'sneha.rao2022@vitstudent.ac.in', blockId: 'A', roomNo: '312', profileStatus: 'VERIFIED' },
  { id: 'stu-kabir', name: 'Kabir Singh', email: 'kabir.singh2024@vitstudent.ac.in', blockId: 'B', roomNo: '207', profileStatus: 'VERIFIED' },
]

// Each floor has two wings, each with its own shared washroom, so a washroom request says which.
export const WINGS = ['Left', 'Right'] as const
export type Wing = (typeof WINGS)[number]
export const FULL_ROOM = 'Full room'
export const washroomArea = (wing: Wing) => `Washroom (${wing.toLowerCase()} wing)`
