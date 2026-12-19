import { useState } from 'react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'

const LOGO = '/partners/asbg-vit.png'

/** "In partnership with" strip: the AWS Student Builder Group at VIT logo with its name beside it. */
export function Partners({ size = 'md', className }: { size?: 'sm' | 'md'; className?: string }) {
  const [missing, setMissing] = useState(false)
  return (
    <div className={cn('flex flex-col items-center gap-2', className)}>
      <p className="text-[11px] font-semibold text-muted">{t('In partnership with')}</p>
      <div className={cn('flex items-center', size === 'sm' ? 'gap-2' : 'gap-3')}>
        {!missing && (
          <img
            src={LOGO}
            alt=""
            onError={() => setMissing(true)}
            className={cn('w-auto object-contain', size === 'sm' ? 'h-8' : 'h-12')}
          />
        )}
        <span className={cn('font-bold leading-tight text-ink', size === 'sm' ? 'text-[11px]' : 'text-xs')}>
          AWS Student Builder Group
          <br />
          <span className="font-semibold text-muted">Vellore Institute of Technology</span>
        </span>
      </div>
    </div>
  )
}
