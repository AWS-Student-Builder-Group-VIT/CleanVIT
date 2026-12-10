import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

const LANGS = [
  { code: 'en', label: 'English' },
  { code: 'ta', label: 'தமிழ்' },
  { code: 'hi', label: 'हिन्दी' },
] as const

export function LanguageSwitcher({ className }: { className?: string }) {
  const { i18n } = useTranslation()
  const current = i18n.language?.slice(0, 2) || 'en'

  return (
    <div
      role="group"
      aria-label="Language"
      className={cn(
        'inline-flex items-center rounded-full bg-white p-0.5 ring-1 ring-line',
        className,
      )}
    >
      {LANGS.map((l) => {
        const active = current === l.code
        return (
          <button
            key={l.code}
            type="button"
            onClick={() => void i18n.changeLanguage(l.code)}
            aria-pressed={active}
            className={cn(
              'rounded-full px-2.5 py-1 text-xs font-semibold transition',
              active ? 'bg-coral-500 text-white' : 'text-muted hover:text-ink',
            )}
          >
            {l.label}
          </button>
        )
      })}
    </div>
  )
}
