import { SendHorizontal } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { useFeedback, usePostFeedback } from '@/lib/queries'
import type { Role } from '@/lib/types'
import { cn, formatDay, formatTime } from '@/lib/utils'
import { Button, Spinner } from './ui'

/** Messages between the student and the block supervisor about one request. */
export function FeedbackThread({ requestId, viewer }: { requestId: string; viewer: Role }) {
  const { data, isLoading } = useFeedback(requestId)
  const post = usePostFeedback(requestId)
  const [text, setText] = useState('')

  const send = (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    post.mutate(text, {
      onSuccess: () => setText(''),
      onError: (err) => toast.error(err.message),
    })
  }

  const other = viewer === 'student' ? 'your supervisor' : 'the student'

  return (
    <section aria-label="Feedback">
      <h2 className="mb-3 text-lg font-bold">Feedback</h2>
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
                    mine ? 'self-end rounded-br-md bg-coral-500 text-white' : 'self-start rounded-bl-md bg-white ring-1 ring-line',
                  )}
                >
                  <p>{f.message}</p>
                  <p className={cn('mt-0.5 text-xs', mine ? 'text-coral-100' : 'text-muted')}>
                    {mine ? 'You' : (f.authorName ?? (f.authorRole === 'student' ? 'Student' : 'Supervisor'))} · {formatDay(f.createdAt)} {formatTime(f.createdAt)}
                  </p>
                </motion.li>
              )
            })}
          </AnimatePresence>
        </ul>
      ) : (
        <p className="mb-4 text-sm text-muted">No messages yet. Anything you write here goes to {other}.</p>
      )}
      <form onSubmit={send} className="flex items-end gap-2">
        <label htmlFor={`fb-${requestId}`} className="sr-only">
          Message
        </label>
        <textarea
          id={`fb-${requestId}`}
          rows={1}
          value={text}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) send(e)
          }}
          placeholder={viewer === 'student' ? 'The bathroom was missed' : 'Housekeeper will come at 2 PM'}
          className="max-h-32 min-h-12 flex-1 resize-none rounded-3xl bg-white px-4 py-3 text-base ring-1 ring-line placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-coral-400"
        />
        <Button type="submit" size="icon" loading={post.isPending} aria-label="Send message">
          {!post.isPending && <SendHorizontal className="size-5" />}
        </Button>
      </form>
    </section>
  )
}
