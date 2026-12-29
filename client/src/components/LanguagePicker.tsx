import { Languages } from 'lucide-react'
import { LANGUAGES, t, useLang } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** English / हिन्दी / தமிழ் switch. Each name is written in its own script so anyone can find theirs. */
export function LanguagePicker({ className, split }: { className?: string; /** Three separate buttons instead of one pill. */ split?: boolean }) {
  const { lang, setLang } = useLang()
  return (
    <div className={cn('flex items-center gap-2', className)}>
      {!split && <Languages className="size-4 shrink-0 text-muted" aria-hidden />}
      <div role="group" aria-label={t('Language')} className={cn('flex', split ? 'gap-2' : 'gap-1 rounded-full bg-white p-1 ring-1 ring-line')}>
        {LANGUAGES.map((l) => (
          <button
            key={l.code}
            type="button"
            lang={l.code}
            aria-pressed={lang === l.code}
            aria-label={l.code === 'en' ? l.label : `${l.label} (${l.english})`}
            onClick={() => setLang(l.code)}
            className={cn(
              'px-3 text-sm font-semibold transition',
              split ? 'h-9 rounded-xl' : 'h-8 rounded-full',
              lang === l.code ? 'bg-brand-500 text-on-brand' : split ? 'bg-white ring-1 ring-line hover:bg-brand-50' : 'text-muted hover:text-ink',
            )}
          >
            {l.label}
          </button>
        ))}
      </div>
    </div>
  )
}

