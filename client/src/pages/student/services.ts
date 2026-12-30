import type { Service } from '@/components/CleaningArt'

/** The four kinds of cleaning, each with its own soft colour. */
export const SERVICES: { label: Service; tint: string }[] = [
  { label: 'Room', tint: '!bg-[linear-gradient(150deg,#fff,#ffe0b0)]' },
  { label: 'Washroom', tint: '!bg-[linear-gradient(150deg,#fff,#d3e0ff)]' },
  { label: 'Dustbin', tint: '!bg-[linear-gradient(150deg,#fff,#ffd5bf)]' },
  { label: 'Corridor', tint: '!bg-[linear-gradient(150deg,#fff,#dedffc)]' },
]
