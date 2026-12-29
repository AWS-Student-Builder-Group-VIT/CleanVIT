import { blockUsername } from '@/lib/blocks'
import type { Block, Student } from '@/lib/types'

// Demo data for the in-browser mock API only. The real backend uses Yash's seed script
// and stores bcrypt hashes, never plain passwords.

export const SEED_BLOCKS: Block[] = [
  ...['A', 'B', 'C', 'D', 'G', 'J', 'M', 'Q', 'R', 'T'].map((id) => ({ id, name: `MH ${id}` })),
  ...['A', 'B'].map((id) => ({ id: `LH-${id}`, name: `LH ${id}` })),
]
/** Demo blocks where, like in the real one, 101 is on the ground floor. */
export const SEED_GROUND_IS_1 = ['J']

export const DEMO_SUPERVISOR_PASSWORD = 'clean123'

export const SEED_SUPERVISORS = SEED_BLOCKS.map((b) => ({
  id: `sup-${b.id.toLowerCase()}`,
  username: blockUsername(b.id), // like the real database: supA, supB …; newer blocks have the hostel in it: supLHA
  name: `${b.name} supervisor`,
  blockId: b.id,
  password: DEMO_SUPERVISOR_PASSWORD,
}))

export const SEED_CLEANERS = [
  { id: 'cln-ramesh', username: 'HK-0421', name: 'Ramesh Kumar', blockId: 'A', minFloor: 1, maxFloor: 3, password: DEMO_SUPERVISOR_PASSWORD },
  { id: 'cln-suresh', username: 'HK-0533', name: 'Suresh Babu', blockId: 'A', minFloor: 4, maxFloor: 6, password: DEMO_SUPERVISOR_PASSWORD },
  { id: 'cln-lakshmi', username: 'HK-0547', name: 'Lakshmi Devi', blockId: 'A', minFloor: 4, maxFloor: 6, password: DEMO_SUPERVISOR_PASSWORD },
  { id: 'cln-arumugam', username: 'HK-0552', name: 'Arumugam Selvan', blockId: 'A', minFloor: 7, maxFloor: 9, password: DEMO_SUPERVISOR_PASSWORD },
  { id: 'cln-meena', username: 'HK-0561', name: 'Meena Kumari', blockId: 'A', minFloor: null, maxFloor: null, password: DEMO_SUPERVISOR_PASSWORD },
  { id: 'cln-manoj', username: 'HK-0600', name: 'Manoj Yadav', blockId: 'B', minFloor: null, maxFloor: null, password: DEMO_SUPERVISOR_PASSWORD },
]

export const SEED_SUPERADMIN = {
  id: 'sa-1',
  username: 'mhdirector',
  name: 'Superadmin',
  blockId: null as string | null,
  password: DEMO_SUPERVISOR_PASSWORD,
}

/** Booking slots run all day, every 15 minutes (the last one ends at 24:00, midnight). Same as the server. */
const DEFAULT_SLOT_WINDOWS = [['00:00', '24:00']] as const
const SLOT_MINUTES = 15
const formatSlotTime = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

export const DEFAULT_SLOTS = DEFAULT_SLOT_WINDOWS.flatMap(([from, to], windowIndex) => {
  const start = Number(from.slice(0, 2)) * 60 + Number(from.slice(3))
  const end = Number(to.slice(0, 2)) * 60 + Number(to.slice(3))
  return Array.from({ length: (end - start) / SLOT_MINUTES }, (_, index) => {
    const startTime = formatSlotTime(start + index * SLOT_MINUTES)
    const endTime = formatSlotTime(start + (index + 1) * SLOT_MINUTES)
    const sortOrder = windowIndex * ((end - start) / SLOT_MINUTES) + index + 1
    return { id: `slot-${sortOrder}`, label: `${startTime} - ${endTime}`, startTime, endTime, durationMinutes: SLOT_MINUTES, isActive: true, sortOrder }
  })
})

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
  { id: 'stu-rahul', name: 'Rahul Kumar', email: 'rahul.kumar2022@vitstudent.ac.in', regNo: '22BCE9001', blockId: 'A', roomNo: '418', profileStatus: 'VERIFIED' },
  { id: 'stu-arjun', name: 'Arjun Mehta', email: 'arjun.mehta2023@vitstudent.ac.in', regNo: '23BCE9002', blockId: 'A', roomNo: '105', profileStatus: 'VERIFIED' },
  { id: 'stu-sahil', name: 'Sahil Rao', email: 'sahil.rao2022@vitstudent.ac.in', regNo: '22BCE9003', blockId: 'A', roomNo: '312', profileStatus: 'VERIFIED' },
  { id: 'stu-kabir', name: 'Kabir Singh', email: 'kabir.singh2024@vitstudent.ac.in', regNo: '24BCE9004', blockId: 'B', roomNo: '207', profileStatus: 'VERIFIED' },
  { id: 'stu-dev', name: 'Dev Sharma', email: 'dev.sharma2023@vitstudent.ac.in', regNo: '23BCE9005', blockId: 'B', roomNo: '512', profileStatus: 'VERIFIED' },
  { id: 'stu-nikhil', name: 'Nikhil Iyer', email: 'nikhil.iyer2022@vitstudent.ac.in', regNo: '22BCE9006', blockId: 'C', roomNo: '1104', profileStatus: 'VERIFIED' },
  // New students waiting for the warden to approve their room (Approvals page).
  { id: 'stu-aarav', name: 'Aarav Sharma', email: 'aarav.sharma2025@vitstudent.ac.in', regNo: '25BCE9007', blockId: 'Q', roomNo: '305', profileStatus: 'VERIFIED' },
  { id: 'stu-aman', name: 'Aman Verma', email: 'aman.verma2025@vitstudent.ac.in', regNo: '25BCE9008', blockId: 'A', roomNo: '221', profileStatus: 'PENDING_APPROVAL' },
  { id: 'stu-rohan', name: 'Rohan Das', email: 'rohan.das2025@vitstudent.ac.in', regNo: '25BCE9009', blockId: 'C', roomNo: '903', profileStatus: 'PENDING_APPROVAL' },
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
