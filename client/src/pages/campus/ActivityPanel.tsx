import { useEffect, useState } from 'react'
import { blockLabel } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import { useActivityLog } from '@/lib/queries'
import type { ActivityKind, AuditLogItem } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, ErrorNote, Spinner } from '@/components/ui'
import { SearchBox, when } from './parts'

const isBlock = (action: string) => /^(BLOCK_|ROOMS_ADD|ROOMS_LAYOUT|ROOMS_BEDS|ROOM_DELETE)/.test(action)

/** One line of the log in plain words. {name} is the person or block; {n} how many rows or rooms. */
function sentence(item: AuditLogItem): string {
  const raw = item.targetName
  const name = !raw ? t('someone') : isBlock(item.action) ? blockLabel(raw) : raw
  const n = item.count ?? 0
  switch (item.action) {
    case 'BLOCK_CREATE': return t('Added {name} with {n} rooms', { name, n })
    case 'BLOCK_RENAME': return t('Renamed a block to {name}', { name })
    case 'BLOCK_DELETE': return t('Deleted {name}', { name })
    case 'BLOCK_CLOSE': return t('Closed {name}', { name })
    case 'BLOCK_REOPEN': return t('Reopened {name}', { name })
    case 'ROOMS_ADD': return t('Added {n} rooms to {name}', { name, n })
    case 'ROOM_DELETE': return t('Deleted a room in {name}', { name })
    case 'ROOMS_IMPORT': return t('Imported {n} rooms from a file', { n })
    case 'STAFF_IMPORT': return t('Imported {n} cleaning staff from a file', { n })
    case 'SUPERVISORS_IMPORT': return t('Imported {n} supervisors from a file', { n })
    case 'STUDENTS_IMPORT':
    case 'STUDENTS_BULK_IMPORT': return t('Imported {n} students from a file', { n })
    case 'YEAR_END': return t('Ended the year and removed {n} students', { n })
    case 'STUDENT_CREATE': return t('Added student {name}', { name })
    case 'STUDENT_UPDATE': return t('Changed the details of {name}', { name })
    case 'STUDENT_MOVE': return t('Moved {name} to another room', { name })
    case 'STUDENT_DELETE': return raw ? t('Deleted {name}', { name }) : t('Deleted a student')
    case 'SUPERVISOR_CREATE': return t('Added supervisor {name}', { name })
    case 'SUPERVISOR_UPDATE': return t('Changed the details of {name}', { name })
    case 'SUPERVISOR_DELETE': return t('Deleted {name}', { name })
    case 'SUPERVISOR_PASSWORD_RESET': return t('Made a new password for {name}', { name })
    case 'ROOMS_LAYOUT': return t('Changed the layout of {n} rooms in {name}', { name, n })
    case 'ROOMS_BEDS': return t('Set the beds of {n} rooms in {name}', { name, n })
    case 'STAFF_CREATE': return t('Added {name} to the cleaning staff', { name })
    case 'STAFF_UPDATE': return t('Changed the details of {name}', { name })
    case 'USER_ACTIVATE':
    case 'ACTIVATE_USER': return t('{name} turned on', { name })
    case 'USER_DEACTIVATE':
    case 'DEACTIVATE_USER':
    case 'SUPERVISOR_REMOVE':
    case 'STUDENT_DEACTIVATE': return t('{name} turned off', { name })
    case 'UPSERT_FLOOR_GROUP': return t('Changed a booking limit')
    case 'UPSERT_TIME_SLOT': return t('Changed a booking time')
    case 'LOGIN_LOCKOUT': return t('{name} was locked out after too many wrong passwords', { name })
    default: {
      const words = item.action.toLowerCase().replace(/_/g, ' ')
      return words ? words[0]!.toUpperCase() + words.slice(1) : t('Unknown change')
    }
  }
}

const KINDS: [ActivityKind | '', string][] = [
  ['', 'All'],
  ['blocks', 'Blocks and rooms'],
  ['students', 'Students'],
  ['supervisors', 'Supervisors'],
  ['staff', 'Cleaning staff'],
]

/** Every change made to the hostel's setup, newest first, a page at a time. */
export default function ActivityPanel() {
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<ActivityKind | ''>('')
  // Search once the typing stops, not on every letter.
  useEffect(() => {
    const id = setTimeout(() => setQ(typed.trim()), 300)
    return () => clearTimeout(id)
  }, [typed])
  const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } = useActivityLog({ q: q || undefined, kind: kind || undefined })
  if (isLoading) return <Spinner />
  if (error && !data) return <ErrorNote message={error.message} />
  const items = data?.pages.flatMap((p) => p.items) ?? []
  // An older server sends the newest 100 whatever is asked, so searching there would mislead.
  const searchable = data?.pages[0]?.more !== undefined
  return (
    <section className="max-w-3xl">
      {searchable && (
        <div className="mb-3 space-y-2">
          <SearchBox label={t('Search a person or block')} value={typed} onChange={setTyped} />
          <div role="group" aria-label={t('Show')} className="flex flex-wrap gap-2">
            {KINDS.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)} className={cn('h-9 rounded-full px-3.5 text-sm font-semibold transition', kind === id ? 'bg-brand-500 text-on-brand' : 'bg-white ring-1 ring-line hover:bg-brand-50')}>
                {t(label)}
              </button>
            ))}
          </div>
        </div>
      )}
      {items.length === 0 ? (
        <p className="rounded-3xl bg-white p-8 text-center text-sm text-muted ring-1 ring-line">{q || kind ? t('Nothing found.') : t('Nothing has been changed yet.')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-3xl bg-white ring-1 ring-line">
          {items.map((item) => (
            <li key={item.id} className="px-4 py-3">
              <div className="text-[15px] font-semibold">{sentence(item)}</div>
              <div className="text-sm text-muted">
                {item.actorName ?? t('CleanVIT')} · {when(item.at)}
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <div className="mt-3"><ErrorNote message={error.message} /></div>}
      {hasNextPage && (
        <Button variant="secondary" className="mt-3 w-full" loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>
          {t('Show older')}
        </Button>
      )}
    </section>
  )
}
