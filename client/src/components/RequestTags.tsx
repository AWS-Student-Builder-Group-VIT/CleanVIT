import { Frown, Repeat2 } from 'lucide-react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { CleaningRequest } from '@/lib/types'

const tag = 'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1'

/** What a supervisor should notice before opening a request. */
export function RequestTags({ request: r, className }: { request: CleaningRequest; className?: string }) {
  if (!r.badFeedback && !r.parentRequestId) return null
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)}>
      {r.parentRequestId && (
        <span className={cn(tag, 'bg-amber-50 text-amber-900 ring-amber-200')}>
          <Repeat2 className="size-3.5" aria-hidden />
          {t('Repeat request')}
        </span>
      )}
      {r.badFeedback && (
        <span className={cn(tag, 'bg-red-50 text-red-700 ring-red-200')}>
          <Frown className="size-3.5" aria-hidden />
          {t('Bad feedback')}
        </span>
      )}
    </div>
  )
}
