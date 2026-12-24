import { dateLocale, t } from '@/lib/i18n'
import { useActivityLog } from '@/lib/queries'
import type { AuditLogItem } from '@/lib/types'
import { ErrorNote, Spinner } from '@/components/ui'

const isBlock = (action: string) => /^(BLOCK_|ROOMS_ADD|ROOMS_BEDS|ROOM_DELETE)/.test(action)

/** One line of the log in plain words. {name} is the person or block; {n} how many rows or rooms. */
function sentence(item: AuditLogItem): string {
  const raw = item.targetName
  const name = !raw ? t('someone') : isBlock(item.action) && /^[A-Z0-9]{1,3}$/.test(raw) ? `${raw}-block` : raw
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
    case 'STUDENTS_IMPORT':
    case 'STUDENTS_BULK_IMPORT': return t('Imported {n} students from a file', { n })
    case 'STUDENT_CREATE': return t('Added student {name}', { name })
    case 'STUDENT_UPDATE': return t('Changed the details of {name}', { name })
    case 'STUDENT_MOVE': return t('Moved {name} to another room', { name })
    case 'STUDENT_DELETE': return raw ? t('Deleted {name}', { name }) : t('Deleted a student')
    case 'SUPERVISOR_CREATE': return t('Added supervisor {name}', { name })
    case 'SUPERVISOR_UPDATE': return t('Changed the details of {name}', { name })
    case 'SUPERVISOR_DELETE': return t('Deleted {name}', { name })
    case 'SUPERVISOR_PASSWORD_RESET': return t('Made a new password for {name}', { name })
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
      return words[0]!.toUpperCase() + words.slice(1)
    }
  }
}

/** The last 100 changes made to the hostel's setup, newest first. */
export default function ActivityPanel() {
  const { data, isLoading, error } = useActivityLog()
  if (isLoading) return <Spinner />
  if (error) return <ErrorNote message={error.message} />
  if (!data?.length) return <p className="max-w-3xl rounded-3xl bg-white p-8 text-center text-sm text-muted ring-1 ring-line">{t('Nothing has been changed yet.')}</p>
  return (
    <ul className="max-w-3xl divide-y divide-line rounded-3xl bg-white ring-1 ring-line">
      {data.map((item) => (
        <li key={item.id} className="px-4 py-3">
          <div className="text-[15px] font-semibold">{sentence(item)}</div>
          <div className="text-sm text-muted">
            {item.actorName ?? t('CleanVIT')} · {new Date(item.at).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
          </div>
        </li>
      ))}
    </ul>
  )
}
