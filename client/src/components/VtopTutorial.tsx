import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Clock3, Play, X } from 'lucide-react'
import { t } from '@/lib/i18n'

const VIDEO_SRC = '/tutorials/vtop-timetable-demo.mp4'

/** On-demand VTOP walkthrough. The MP4 is not mounted or requested until the user opens the player. */
export function VtopTutorial() {
  const [open, setOpen] = useState(false)
  const [playbackError, setPlaybackError] = useState(false)

  useEffect(() => {
    if (!open) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [open])

  return (
    <>
      <section className="mt-5 overflow-hidden rounded-2xl border border-line bg-sand/70">
        <div className="grid sm:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
          <button
            type="button"
            onClick={() => { setPlaybackError(false); setOpen(true) }}
            aria-label={t('Watch walkthrough')}
            className="group relative aspect-video w-full overflow-hidden bg-ink text-left sm:aspect-auto sm:min-h-44"
          >
            <div aria-hidden className="absolute inset-0 overflow-hidden bg-[#edf3f8] p-3 transition duration-300 group-hover:scale-[1.025] sm:p-4">
              <div className="h-5 rounded-t-md bg-[#173f70]" />
              <div className="rounded-b-md bg-white p-2 shadow-sm sm:p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="truncate text-[9px] font-extrabold tracking-wide text-[#174a7e] sm:text-xs">VTOP · REGISTERED COURSES</span>
                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[8px] font-semibold text-emerald-700 sm:text-[10px]">Approved</span>
                </div>
                <div className="grid grid-cols-[.65fr_1.5fr_.8fr_.7fr] gap-px overflow-hidden rounded bg-[#c9d7e3]">
                  {Array.from({ length: 20 }, (_, index) => (
                    <span key={index} className={index < 4 ? 'h-3 bg-[#e1edf5] sm:h-4' : 'h-3 bg-white sm:h-4'} />
                  ))}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <span className="h-1.5 w-16 rounded-full bg-[#dce6ef]" />
                  <span className="h-1.5 w-10 rounded-full bg-[#dce6ef]" />
                  <span className="h-1.5 w-12 rounded-full bg-[#dce6ef]" />
                </div>
              </div>
            </div>
            <span className="absolute inset-0 bg-ink/10 transition group-hover:bg-ink/25" />
            <span className="absolute left-3 top-3 rounded-full bg-ink/80 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
              {t('VTOP walkthrough')}
            </span>
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid size-14 place-items-center rounded-full bg-brand-500 text-on-brand shadow-lg ring-4 ring-white/35 transition group-hover:scale-105">
                <Play className="ml-0.5 size-6 fill-current" aria-hidden />
              </span>
            </span>
            <span className="absolute bottom-3 right-3 rounded-full bg-ink/80 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
              {t('38 seconds')}
            </span>
          </button>

          <div className="flex flex-col justify-center p-4 sm:p-5">
            <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-brand-700">
              <span className="size-2 rounded-full bg-brand-500" />
              {t('Quick guide')}
            </div>
            <h3 className="text-base font-extrabold tracking-tight text-ink sm:text-lg">
              {t('Import your VTOP timetable')}
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              {t('See how to copy your registered-course table from VTOP and bring it into CleanVIT. It only takes a moment.')}
            </p>
            <button
              type="button"
              onClick={() => { setPlaybackError(false); setOpen(true) }}
              className="mt-4 inline-flex min-h-11 w-fit items-center gap-2 rounded-(--btn-radius) bg-brand-500 px-4 py-2.5 text-sm font-bold text-on-brand transition hover:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
            >
              <Play className="size-4 fill-current" aria-hidden />
              {t('Watch walkthrough')}
            </button>
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
              <Clock3 className="size-3.5" aria-hidden />
              {t('0:38 · Plays inside CleanVIT')}
            </p>
          </div>
        </div>
      </section>

      <AnimatePresence>
        {open && (
          <motion.div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/75 p-3 backdrop-blur-sm sm:p-6"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setOpen(false)
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="vtop-tutorial-title"
              className="w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl"
              initial={{ opacity: 0, y: 14, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.985 }}
              transition={{ duration: 0.18 }}
            >
              <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <h3 id="vtop-tutorial-title" className="truncate text-sm font-extrabold text-ink sm:text-base">
                    {t('Import your VTOP timetable')}
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">{t('A 38-second step-by-step walkthrough')}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={t('Close')}
                  className="grid size-10 shrink-0 place-items-center rounded-full bg-sand text-ink transition hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500"
                >
                  <X className="size-5" aria-hidden />
                </button>
              </div>
              <div className="bg-black">
                <video
                  src={VIDEO_SRC}
                  onError={() => setPlaybackError(true)}

                  controls
                  playsInline
                  preload="none"
                  className="block max-h-[min(72vh,720px)] w-full"
                >
                  {t('Your browser does not support HTML video.')}
                </video>
              </div>
              {playbackError && (
                <p role="alert" className="bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  The video file is missing. Add <code>tutorials/vtop-timetable-demo.mp4</code> inside the web app's <code>public</code> folder, then refresh.
                </p>
              )}
              <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-muted sm:px-5">
                <span>{t('Tip: You can pause or replay this guide at any time.')}</span>
                <button type="button" onClick={() => setOpen(false)} className="shrink-0 font-semibold text-brand-700 hover:text-brand-900">
                  {t('Close')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
