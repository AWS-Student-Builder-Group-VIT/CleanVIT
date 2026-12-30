import { SendHorizontal } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { useFeedback, usePostFeedback } from '@/lib/queries'
import type { Role } from '@/lib/types'
import { cn, formatDay, formatTime } from '@/lib/utils'
import { Button, Chip, Spinner } from './ui'

const LINK_PATTERN = /\b(?:[a-z][a-z\d+.-]{1,20}:\/\/\S+|www\.\S+|(?<![@\w])(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,}(?:\/[^\s]*)?)/i

const QUICK_FEEDBACK = ['Cleaned well', 'Missed a spot', 'Staff arrived late', 'Needs better cleaning']

/** Messages between the student and the block supervisor about one request. */
export function FeedbackThread({ requestId, viewer, canWrite = true }: { requestId: string; viewer: Role; canWrite?: boolean }) {
  const { data, isLoading } = useFeedback(requestId)
  const post = usePostFeedback(requestId)
  const [text, setText] = useState('')
  const [linkError, setLinkError] = useState(false)
  const { session } = useAuth()
  // A student gets 2 messages per request (the server enforces it too).
  const sent =
    viewer === 'student'
      ? (data?.filter((f) => f.authorRole === 'student' && (f.authorId ? f.authorId === session?.user.id : f.authorName === session?.user.name)).length ?? 0)
      : 0
  const full = sent >= 2

  const send = (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim() || full || post.isPending) return
    if (LINK_PATTERN.test(text)) {
      setLinkError(true)
      return
    }
    post.mutate(text, {
      onSuccess: () => { setText(''); setLinkError(false) },
      onError: (err) => toast.error(err.message),
    })
  }

  // Nothing to read and nothing to write: leave the section out.
  if (!canWrite && !data?.length) return null

  return (
    <section aria-label={t('Feedback')}>
      <h2 className="mb-3 text-lg font-bold">{t('Feedback')}</h2>
      {isLoading ? (
        <Spinner className="py-4" />
      ) : data && data.length > 0 ? (
        <ul className="mb-4 flex flex-col gap-2">
          <AnimatePresence initial={false}>
            {data.map((f) => {
              const mine = f.authorRole === viewer
              return (
                <motion.li
                  key={f.id}
                  layout
                  initial={{ opacity: 0, y: 8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  className={cn(
                    'max-w-[85%] rounded-3xl px-4 py-2.5 text-[15px]',
                    mine ? 'self-end rounded-br-md bg-brand-500 text-on-brand' : 'self-start rounded-bl-md bg-white ring-1 ring-line',
                  )}
                >
                  {viewer !== 'student' && f.sentiment && <ReviewTag sentiment={f.sentiment} />}
                  <p>{f.message}</p>
                  <p className={cn('mt-0.5 text-xs', mine ? 'text-ink/60' : 'text-muted')}>
                    {mine ? t('You') : (f.authorName ?? (f.authorRole === 'student' ? t('Student') : t('Supervisor')))} · {formatDay(f.createdAt)} {formatTime(f.createdAt)}
                  </p>
                </motion.li>
              )
            })}
          </AnimatePresence>
        </ul>
      ) : (
        <p className="mb-4 text-sm text-muted">{viewer === 'student' ? t('No messages yet. Anything you write here goes to your supervisor.') : t('No messages yet. Anything you write here goes to the student.')}</p>
      )}
      {canWrite && sent === 1 && <p className="mb-2 text-sm text-amber-700">{t('1 feedback left for this request.')}</p>}
      {canWrite && full && <p className="mb-2 text-sm text-muted">{t('Feedback limit reached (2/2).')}</p>}
      {canWrite && viewer === 'student' && (
        <fieldset disabled={full} className="disabled:opacity-50">
          <div className="mb-3 flex flex-wrap gap-2">
            {QUICK_FEEDBACK.map((q) => (
              <Chip key={q} selected={text === t(q)} onClick={() => { setText(t(q)); setLinkError(false) }}>
                {t(q)}
              </Chip>
            ))}
          </div>
        </fieldset>
      )}
      {canWrite && (
        <form onSubmit={send} className="flex items-end gap-2">
          <label htmlFor={`fb-${requestId}`} className="sr-only">
            {t('Message')}
          </label>
          <textarea
            id={`fb-${requestId}`}
            rows={1}
            value={text}
            disabled={full}
            maxLength={500}
            onChange={(e) => { setText(e.target.value); setLinkError(false) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) send(e)
            }}
            placeholder={viewer === 'student' ? t('The bathroom was missed') : t('Housekeeper will come at 2 PM')}
            className="max-h-32 min-h-12 flex-1 resize-none rounded-3xl bg-white px-4 py-3 text-base ring-1 ring-line placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-brand-400"
          />
          <Button type="submit" size="icon" loading={post.isPending} disabled={full} aria-label={t('Send message')}>
            {!post.isPending && <SendHorizontal className="size-5" />}
          </Button>
        </form>
      )}
      {linkError && <p role="alert" className="mt-2 text-sm text-red-700">{t("Links aren't allowed in feedback messages.")}</p>}
    </section>
  )
}

/** Automatic good/bad mark on a student's message. Rendered for the supervisor side only. */
function ReviewTag({ sentiment }: { sentiment: 'good' | 'bad' }) {
  const good = sentiment === 'good'
  return (
    <span
      className={cn(
        'mb-1 inline-block rounded-md px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide',
        good ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800',
      )}
    >
      {good ? t('Good review') : t('Bad review')}
    </span>
  )
}

