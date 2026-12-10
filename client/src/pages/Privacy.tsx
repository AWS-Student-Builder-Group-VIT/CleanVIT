import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Logo } from '@/components/ui'

const UPDATED = '10 December 2026'
const REPO = 'https://github.com/AWS-Student-Builder-Group-VIT/CleanVIT'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-lg font-bold">{title}</h2>
      <div className="mt-2 space-y-2 text-[15px] leading-relaxed text-muted">{children}</div>
    </section>
  )
}

export default function Privacy() {
  return (
    <main className="mx-auto min-h-dvh max-w-2xl px-6 py-10">
      <Link to="/login" className="inline-flex items-center gap-2 font-semibold">
        <Logo className="size-8" />
        CleanVIT
      </Link>

      <h1 className="mt-8 text-[36px] font-extrabold leading-tight tracking-tight">Privacy policy</h1>
      <p className="mt-2 text-sm text-muted">Last updated {UPDATED}</p>

      <p className="mt-6 text-[15px] leading-relaxed text-muted">
        CleanVIT lets hostel students at VIT ask for room cleaning and lets block supervisors handle those requests. It
        is built by the AWS Student Builder Group VIT. This page explains what we keep and why.
      </p>

      <Section title="What we collect">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b>From Google sign-in:</b> your name and email address. We don't ask Google for anything else, and we never
            see your Google password.
          </li>
          <li>
            <b>What you enter:</b> your hostel block and room number, your cleaning requests (what to clean, when you're
            free, any note) and any messages you send about a request.
          </li>
          <li>
            <b>To keep you signed in:</b> a sign-in cookie, and the browser name it was created on so you can recognise
            your sessions.
          </li>
        </ul>
      </Section>

      <Section title="How we use it">
        <p>
          Only to run CleanVIT: to send your request to your block's supervisor, show you its progress, and stop other
          people from signing in as you. We don't sell your data, show ads, or share it with anyone outside the hostel
          staff who handle your requests.
        </p>
      </Section>

      <Section title="Who can see it">
        <p>
          Your block's supervisor sees your room number and your requests. Supervisors of other blocks don't. Hostel
          admins can see records for all blocks. Your email address is stored encrypted.
        </p>
      </Section>

      <Section title="How long we keep it">
        <p>
          While you use CleanVIT. This is a student project, so test data may be wiped at any time. To have your account
          and requests deleted sooner, ask us using the link below.
        </p>
      </Section>

      <Section title="Contact">
        <p>
          Questions or deletion requests: open an issue at{' '}
          <a href={REPO} className="font-semibold text-coral-600 underline" target="_blank" rel="noreferrer">
            github.com/AWS-Student-Builder-Group-VIT/CleanVIT
          </a>{' '}
          or speak to any member of the AWS Student Builder Group VIT.
        </p>
      </Section>
    </main>
  )
}
