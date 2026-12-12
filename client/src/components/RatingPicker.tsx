import { Star } from 'lucide-react'
import { t } from '@/lib/i18n'
import { RATING_ISSUE_LABEL, RATING_ISSUES, type RatingInput } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Chip } from './ui'

/** Five stars, then (for 1-4 stars) chips for what went wrong. Value null = not rated yet. */
export function RatingPicker({ value, onChange }: { value: RatingInput | null; onChange: (v: RatingInput | null) => void }) {
  const stars = value?.rating ?? 0
  const toggle = (issue: (typeof RATING_ISSUES)[number]) => {
    if (!value) return
    const issues = value.issues.includes(issue) ? value.issues.filter((i) => i !== issue) : [...value.issues, issue]
    onChange({ ...value, issues })
  }
  return (
    <div>
      <p className="text-sm font-semibold">{t('How was the cleaning?')} <span className="font-normal text-muted">{t('(optional)')}</span></p>
      <div className="mt-2 flex gap-1" role="radiogroup" aria-label={t('Rating')}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={t('{n} out of 5', { n })}
            onClick={() => onChange(stars === n ? null : { rating: n, issues: n === 5 ? [] : (value?.issues ?? []) })}
            className="grid size-11 place-items-center rounded-full transition active:scale-90"
          >
            <Star className={cn('size-8', n <= stars ? 'fill-amber-400 text-amber-400' : 'text-line')} strokeWidth={1.5} aria-hidden />
          </button>
        ))}
      </div>
      {stars > 0 && stars < 5 && (
        <div className="mt-3">
          <p className="text-sm text-muted">{t('What could be better?')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {RATING_ISSUES.map((issue) => (
              <Chip key={issue} selected={value?.issues.includes(issue) ?? false} onClick={() => toggle(issue)}>
                {t(RATING_ISSUE_LABEL[issue])}
              </Chip>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** Read-only stars, e.g. "★★★★☆". */
export function Stars({ rating, className }: { rating: number; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)} role="img" aria-label={t('{n} out of 5', { n: rating })}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn('size-3.5', n <= rating ? 'fill-amber-400 text-amber-400' : 'text-muted/50')} strokeWidth={1.5} aria-hidden />
      ))}
    </span>
  )
}
