import { useState } from 'react'
import { cn } from '@/lib/utils'

// Partner logos live in public/partners/. Until a file is added, its name shows as text.
const PARTNERS = [
  { src: '/partners/aws.png', name: 'AWS' },
  { src: '/partners/aws-student-builder-group.png', name: 'AWS Student Builder Group' },
  { src: '/partners/vit.png', name: 'VIT Vellore' },
]

function PartnerLogo({ src, name, size }: { src: string; name: string; size: 'sm' | 'md' }) {
  const [missing, setMissing] = useState(false)
  if (missing) {
    return <span className={cn('whitespace-nowrap font-bold text-ink/70', size === 'sm' ? 'text-[11px]' : 'text-xs')}>{name}</span>
  }
  return <img src={src} alt={name} onError={() => setMissing(true)} className={cn('w-auto object-contain', size === 'sm' ? 'h-5' : 'h-7')} />
}

/** "In partnership with" strip: AWS, AWS Student Builder Group and VIT Vellore. */
export function Partners({ size = 'md', className }: { size?: 'sm' | 'md'; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center gap-2', className)}>
      <p className="text-[11px] font-semibold text-muted">In partnership with</p>
      <div className={cn('flex flex-wrap items-center justify-center', size === 'sm' ? 'gap-3' : 'gap-5')}>
        {PARTNERS.map((p, i) => (
          <div key={p.name} className="flex items-center gap-3">
            {i > 0 && <span aria-hidden className="h-5 w-px bg-line" />}
            <PartnerLogo {...p} size={size} />
          </div>
        ))}
      </div>
    </div>
  )
}
