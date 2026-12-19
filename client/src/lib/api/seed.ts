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

export const SEED_CLEANERS = [
  { id: 'cln-ramesh', username: 'cleanRamesh', name: 'Ramesh Kumar', blockId: 'A', password: DEMO_SUPERVISOR_PASSWORD },
  { id: 'cln-suresh', username: 'cleanSuresh', name: 'Suresh Babu', blockId: 'A', password: DEMO_SUPERVISOR_PASSWORD },
  { id: 'cln-manoj', username: 'cleanManoj', name: 'Manoj Yadav', blockId: 'B', password: DEMO_SUPERVISOR_PASSWORD },
]

export const SEED_SUPERADMIN = {
  id: 'sa-1',
  username: 'mhdirector',
  name: 'MH Director',
  blockId: null as string | null,
  password: DEMO_SUPERVISOR_PASSWORD,
}

export const DEFAULT_SLOTS = [
  { id: 'slot-1', label: '09:00 - 09:30', startTime: '09:00', endTime: '09:30', durationMinutes: 30, isActive: true, sortOrder: 1 },
  { id: 'slot-2', label: '09:30 - 10:00', startTime: '09:30', endTime: '10:00', durationMinutes: 30, isActive: true, sortOrder: 2 },
  { id: 'slot-3', label: '10:00 - 10:30', startTime: '10:00', endTime: '10:30', durationMinutes: 30, isActive: true, sortOrder: 3 },
  { id: 'slot-4', label: '10:30 - 11:00', startTime: '10:30', endTime: '11:00', durationMinutes: 30, isActive: true, sortOrder: 4 },
  { id: 'slot-5', label: '11:00 - 11:30', startTime: '11:00', endTime: '11:30', durationMinutes: 30, isActive: true, sortOrder: 5 },
  { id: 'slot-6', label: '14:00 - 14:30', startTime: '14:00', endTime: '14:30', durationMinutes: 30, isActive: true, sortOrder: 6 },
  { id: 'slot-7', label: '14:30 - 15:00', startTime: '14:30', endTime: '15:00', durationMinutes: 30, isActive: true, sortOrder: 7 },
  { id: 'slot-8', label: '15:00 - 15:30', startTime: '15:00', endTime: '15:30', durationMinutes: 30, isActive: true, sortOrder: 8 },
]

export function extractFloor(roomNo: string): number {
  const digits = roomNo.replace(/\D/g, '')
  if (!digits) return 1
  if (digits.length <= 2) return 0
  if (digits.length === 3) return Number.parseInt(digits.slice(0, 1), 10)
  return Number.parseInt(digits.slice(0, digits.length - 2), 10)
}

export function getFloorGroup(floor: number): { name: string; minFloor: number; maxFloor: number } {
  if (floor <= 1) return { name: 'Floors 0-1', minFloor: 0, maxFloor: 1 }
  const idx = Math.floor((floor - 2) / 3)
  const minFloor = 2 + idx * 3
  const maxFloor = minFloor + 2
  return { name: `Floors ${minFloor}-${maxFloor}`, minFloor, maxFloor }
}

export const SEED_STUDENTS: Student[] = [
  { id: 'stu-rahul', name: 'Rahul Kumar', email: 'rahul.kumar2022@vitstudent.ac.in', blockId: 'A', roomNo: '418', profileStatus: 'VERIFIED' },
  { id: 'stu-arjun', name: 'Arjun Mehta', email: 'arjun.mehta2023@vitstudent.ac.in', blockId: 'A', roomNo: '105', profileStatus: 'VERIFIED' },
  { id: 'stu-sahil', name: 'Sahil Rao', email: 'sahil.rao2022@vitstudent.ac.in', blockId: 'A', roomNo: '312', profileStatus: 'VERIFIED' },
  { id: 'stu-kabir', name: 'Kabir Singh', email: 'kabir.singh2024@vitstudent.ac.in', blockId: 'B', roomNo: '207', profileStatus: 'VERIFIED' },
  { id: 'stu-dev', name: 'Dev Sharma', email: 'dev.sharma2023@vitstudent.ac.in', blockId: 'B', roomNo: '512', profileStatus: 'VERIFIED' },
  { id: 'stu-nikhil', name: 'Nikhil Iyer', email: 'nikhil.iyer2022@vitstudent.ac.in', blockId: 'C', roomNo: '1104', profileStatus: 'VERIFIED' },
  // New students waiting for the warden to approve their room (Approvals page).
  { id: 'stu-aman', name: 'Aman Verma', email: 'aman.verma2025@vitstudent.ac.in', blockId: 'A', roomNo: '221', profileStatus: 'PENDING_APPROVAL' },
  { id: 'stu-rohan', name: 'Rohan Das', email: 'rohan.das2025@vitstudent.ac.in', blockId: 'C', roomNo: '903', profileStatus: 'PENDING_APPROVAL' },
]

// Each floor has two wings, each with its own shared washroom, so a washroom request says which.
export const WINGS = ['A', 'B'] as const
export type Wing = (typeof WINGS)[number]
export const FULL_ROOM = 'Full room'
export const washroomArea = (wing: Wing) => `Washroom (Wing ${wing})`
// Requests made before the rename say left/right wing: left is Wing A, right is Wing B.
export const OLD_WASHROOM_AREA: Record<Wing, string> = { A: 'Washroom (left wing)', B: 'Washroom (right wing)' }
// Each floor has two dustbins, one per wing (Wing A and Wing B), so a dustbin request says which.
export const DUSTBIN_WINGS = ['A', 'B'] as const
export type DustbinWing = (typeof DUSTBIN_WINGS)[number]
export const dustbinArea = (wing: DustbinWing) => `Dustbin (Wing ${wing})`
