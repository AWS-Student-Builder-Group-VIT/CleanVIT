import { Bell, CalendarCheck, Languages, type LucideIcon } from 'lucide-react'
import { t } from '@/lib/i18n'
import { ServiceArt, StepArt, type Service, type Step } from './CleaningArt'

/** Below the sign-in button on the first page: how it works, what can be booked, good to know. */
export function LandingInfo() {
  const steps: [Step, string, string][] = [
    ['pick', t('Pick what to clean'), t('Your room and block are filled in for you.')],
    ['time', t('Choose your free time'), t('Pick a time slot that suits you.')],
    ['done', t("Confirm when it's done"), t("Not cleaned? Report it and book again.")],
  ]
  const services: [Service, string][] = [
    ['Room', t('Room')],
    ['Washroom', t('Washroom')],
    ['Dustbin', t('Dustbin')],
    ['Corridor', t('Corridor')],
  ]
  const facts: [LucideIcon, string, string][] = [
    [CalendarCheck, t('156 room cleanings a year'), t('For each room, shared by everyone living in it.')],
    [Bell, t('Updates on your phone'), t('Turn on notifications to know when your request moves.')],
    [Languages, t('In your language'), t('Use the app in English, Hindi or Tamil.')],
  ]
  return (
    <div className="space-y-10 pb-4 pt-2 md:space-y-14 md:pt-8">
      <section aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="text-center text-2xl font-extrabold tracking-tight">{t('How it works')}</h2>
        <ol className="mt-4 grid gap-3 md:grid-cols-3 md:gap-4">
          {steps.map(([art, title, text], i) => (
            <li key={art} className="glass flex items-center gap-4 rounded-3xl p-4 md:flex-col md:p-6 md:text-center">
              <StepArt step={art} className="w-20 shrink-0 md:w-28" />
              <div className="min-w-0">
                <h3 className="font-bold leading-snug">
                  <span className="text-brand-700">{i + 1}.</span> {title}
                </h3>
                <p className="mt-0.5 text-sm text-muted">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="what-to-book">
        <h2 id="what-to-book" className="text-center text-2xl font-extrabold tracking-tight">{t('What you can book')}</h2>
        <ul className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
          {services.map(([art, label]) => (
            <li key={art} className="glass flex min-w-0 flex-col items-center gap-2 rounded-3xl px-2 pb-4 pt-3 text-center text-sm font-bold">
              <ServiceArt service={art} className="w-24 md:w-28" />
              <span className="max-w-full break-words">{label}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="good-to-know">
        <h2 id="good-to-know" className="text-center text-2xl font-extrabold tracking-tight">{t('Good to know')}</h2>
        <ul className="mt-4 grid gap-5 rounded-3xl bg-white/80 p-5 ring-1 ring-line md:grid-cols-3 md:p-6">
          {facts.map(([Icon, title, text]) => (
            <li key={title} className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-700">
                <Icon className="size-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold">{title}</h3>
                <p className="mt-0.5 text-sm text-muted">{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
