import { useSyncExternalStore } from 'react'

// The Superadmin's block filter on the shared screens ('' = every block, MH or LH = that hostel). Kept for the tab,
// so leaving the Overview and coming back keeps the same block.
const KEY = 'cleanvit-director-block'
let value = read()
const listeners = new Set<() => void>()

function read() {
  try {
    return sessionStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

export function setDirectorBlock(next: string) {
  value = next
  try {
    sessionStorage.setItem(KEY, next)
  } catch {
    /* storage blocked: the choice lasts until reload */
  }
  listeners.forEach((l) => l())
}

export function useDirectorBlock(): [string, (blockId: string) => void] {
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => value,
  )
  return [current, setDirectorBlock]
}
