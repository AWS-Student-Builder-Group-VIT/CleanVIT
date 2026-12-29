import { cva, type VariantProps } from 'class-variance-authority'
import { Loader2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { forwardRef, useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import type { RequestStatus } from '@/lib/types'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const button = cva(
  'inline-flex items-center justify-center gap-2 rounded-[var(--btn-radius)] font-semibold transition active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60 select-none',
  {
    variants: {
      variant: {
        primary: 'bg-brand-500 text-on-brand hover:bg-brand-400 shadow-[0_6px_16px_-6px_var(--btn-shadow)]',
        secondary: 'bg-white text-ink ring-1 ring-line hover:bg-brand-50',
        soft: 'bg-brand-50 text-brand-800 hover:bg-brand-100',
        ghost: 'text-muted hover:bg-brand-50 hover:text-ink',
        success: 'bg-emerald-600 text-white hover:bg-emerald-700',
      },
      size: {
        sm: 'h-9 px-4 text-sm',
        md: 'h-11 px-5 text-[15px]',
        lg: 'h-13 px-6 text-base w-full',
        icon: 'size-11',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
)

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button> & { loading?: boolean }

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, loading, children, disabled, ...props },
  ref,
) {
  return (
    <button ref={ref} className={cn(button({ variant, size }), className)} disabled={disabled || loading} {...props}>
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
})

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        'h-12 w-full rounded-2xl bg-white px-4 text-base ring-1 ring-line placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-brand-400',
        className,
      )}
      {...props}
    />
  )
})

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...props },
  ref,
) {
  return (
    <textarea
      ref={ref}
      className={cn(
        'min-h-24 w-full resize-none rounded-2xl bg-white p-4 text-base ring-1 ring-line placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-brand-400',
        className,
      )}
      {...props}
    />
  )
})

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('rounded-3xl bg-white p-5 ring-1 ring-line', className)}>{children}</div>
}

const statusStyle: Record<RequestStatus, string> = {
  PENDING: 'bg-sky-50 text-sky-800 ring-sky-200',
  ASSIGNED: 'bg-purple-50 text-purple-800 ring-purple-200',
  CLEANING_PENDING: 'bg-purple-50 text-purple-800 ring-purple-200',
  DONE: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  REPORTED_UNCLEANED: 'bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-200',
  CANCELLED: 'bg-stone-100 text-stone-700 ring-stone-200',
  NOT_DONE: 'bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-300',
  UNCONFIRMED: 'bg-stone-100 text-stone-600 ring-stone-200',
}
const statusDot: Record<RequestStatus, string> = {
  PENDING: 'bg-aws-blue',
  ASSIGNED: 'bg-aws-purple',
  CLEANING_PENDING: 'bg-aws-purple',
  DONE: 'bg-aws-mint',
  REPORTED_UNCLEANED: 'bg-aws-magenta',
  CANCELLED: 'bg-stone-400',
  NOT_DONE: 'bg-aws-magenta',
  UNCONFIRMED: 'bg-stone-400',
}
export const statusLabel: Record<RequestStatus, string> = {
  PENDING: 'Created',
  ASSIGNED: 'Assigned',
  CLEANING_PENDING: 'In Progress',
  DONE: 'Completed',
  REPORTED_UNCLEANED: 'Reported Uncleaned',
  CANCELLED: 'Cancelled',
  NOT_DONE: "Couldn't clean",
  UNCONFIRMED: 'Not confirmed',
}

export function StatusPill({ status, className }: { status: RequestStatus; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1', statusStyle[status], className)}>
      <span className={cn('size-1.5 rounded-full', statusDot[status])} />
      {t(statusLabel[status])}
    </span>
  )
}

export function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        'h-10 rounded-full px-4 text-sm font-semibold transition active:scale-95',
        selected ? 'bg-brand-500 text-on-brand' : 'bg-white text-muted ring-1 ring-line hover:text-ink',
      )}
    >
      {children}
    </button>
  )
}

/** Fades and lifts each page in. */
export function Page({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <motion.main
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.main>
  )
}

export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <button aria-label={t('Close')} className="absolute inset-0 bg-ink/40" onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal="true"
            className="relative w-full max-w-md rounded-t-[var(--sheet-radius)] bg-white p-6 pb-safe sm:rounded-[var(--sheet-radius)]"
            initial={{ y: 60, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 60, opacity: 0 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
          >
            <div className="mx-auto mb-5 h-1.5 w-10 rounded-full bg-line sm:hidden" />
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function Spinner({ className }: { className?: string }) {
  return (
    <div className={cn('flex justify-center py-10 text-brand-600', className)}>
      <Loader2 className="size-6 animate-spin" aria-label={t('Loading')} />
    </div>
  )
}

export function Logo({ className }: { className?: string }) {
  return <img src="/pwa-192x192.png" alt="" className={cn('size-10 rounded-[22%] shadow-sm ring-1 ring-line', className)} />
}

export function ErrorNote({ message }: { message: string }) {
  return <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700 ring-1 ring-red-200">{message}</p>
}
