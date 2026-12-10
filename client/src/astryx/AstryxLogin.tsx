import { useState } from 'react'
import { ArrowLeft, ClipboardList, GraduationCap, Lock } from 'lucide-react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { ClickableCard } from '@astryxdesign/core/ClickableCard'
import { Divider } from '@astryxdesign/core/Divider'
import { Heading } from '@astryxdesign/core/Heading'
import { HStack } from '@astryxdesign/core/HStack'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { VStack } from '@astryxdesign/core/VStack'
import { api } from '@/lib/api'
import type { Session } from '@/lib/types'
import { DEMO_SUPERVISOR_PASSWORD, SEED_SUPERVISORS } from '@/lib/api/seed'
import { TOKEN_KEY } from '@/lib/auth'
import { demoLogin, DEMO_STUDENT, type DemoRole } from '@/lib/demo'
import { isVitEmail, VIT_EMAIL_DOMAIN } from '@/lib/utils'

type Mode = 'start' | 'student' | 'supervisor'

// Trial only: signs in through the same mock API, saves the session the way the real app
// does, then hands over to the normal app screens.
function enterApp(s: Session) {
  sessionStorage.setItem(TOKEN_KEY, s.token)
  localStorage.setItem(TOKEN_KEY, s.token)
  location.href = s.role === 'student' ? '/student' : '/supervisor'
}

function DemoCard({ icon, title, sub, onClick }: { icon: React.ReactNode; title: string; sub: string; onClick: () => void }) {
  return (
    <ClickableCard label={`Open the ${title.toLowerCase()} demo`} onClick={onClick} padding={3}>
      <HStack gap={2} align="center">
        {icon}
        <VStack gap={0.5}>
          <Text weight="semibold">{title}</Text>
          <Text type="supporting" color="secondary">
            {sub}
          </Text>
        </VStack>
      </HStack>
    </ClickableCard>
  )
}

export function AstryxLogin() {
  const [mode, setMode] = useState<Mode>('start')
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const run = async (fn: () => Promise<Session>) => {
    setBusy(true)
    setError('')
    try {
      enterApp(await fn())
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  const go = (m: Mode) => {
    setError('')
    setMode(m)
  }
  const demo = (who: DemoRole) => run(() => demoLogin(who))

  return (
    <main className="page">
      <div aria-hidden className="blob big" />
      <div aria-hidden className="blob small" />
      <img src="/logo-full.png" alt="CleanVIT: your room, sorted" className="logo" />

      <VStack gap={2}>
        <Heading level={1} type="display-1">
          Your room,
          <br />
          <span className="sorted">sorted.</span>
        </Heading>
        <Text type="large" color="secondary">
          Request hostel room cleaning, track it live, and confirm when it's done. No more WhatsApp threads.
        </Text>
      </VStack>

      {mode === 'start' && (
        <VStack gap={3}>
          <Button label="Continue with VIT Google" variant="primary" size="lg" width="100%" onClick={() => go('student')} />
          <Text type="supporting" color="secondary" justify="center">
            Only @{VIT_EMAIL_DOMAIN} accounts
          </Text>
          <Button label="I'm a block supervisor" variant="ghost" size="lg" width="100%" icon={<Lock size={16} />} onClick={() => go('supervisor')} />
          {api.mode === 'mock' && (
            <>
              <Divider label="Try the demo · no sign-in" />
              <div className="demo-grid">
                <DemoCard icon={<GraduationCap size={20} />} title="Student" sub={`${DEMO_STUDENT.name.split(' ')[0]} · A-${DEMO_STUDENT.roomNo}`} onClick={() => demo('student')} />
                <DemoCard icon={<ClipboardList size={20} />} title="Supervisor" sub="A-block" onClick={() => demo('supervisor')} />
              </div>
            </>
          )}
          {error && <Banner status="error" title={error} />}
        </VStack>
      )}

      {mode === 'student' && (
        <VStack gap={3}>
          <Banner status="info" title="Demo mode" description={`Google sign-in is simulated. Type any @${VIT_EMAIL_DOMAIN} email.`} />
          <TextInput label="VIT email" type="email" autoComplete="email" placeholder={`rahul.sharma2023@${VIT_EMAIL_DOMAIN}`} value={email} onChange={setEmail} hasAutoFocus />
          <TextInput label="Your name" autoComplete="name" placeholder="Rahul Sharma" value={name} onChange={setName} />
          {error && <Banner status="error" title={error} />}
          <Button
            label="Continue"
            variant="primary"
            size="lg"
            width="100%"
            isLoading={busy}
            onClick={() => (isVitEmail(email) ? run(() => api.loginStudent(email, name)) : setError(`Use your @${VIT_EMAIL_DOMAIN} email.`))}
          />
          <Button label="Back" variant="ghost" width="100%" icon={<ArrowLeft size={16} />} onClick={() => go('start')} />
        </VStack>
      )}

      {mode === 'supervisor' && (
        <VStack gap={3}>
          <TextInput label="Username" autoComplete="username" placeholder="a-block" value={username} onChange={setUsername} hasAutoFocus />
          <TextInput label="Password" type="password" autoComplete="current-password" value={password} onChange={setPassword} />
          <Banner
            status="info"
            title="Demo accounts"
            description={`${SEED_SUPERVISORS.map((s) => s.username).join(', ')} · password ${DEMO_SUPERVISOR_PASSWORD}`}
          />
          {error && <Banner status="error" title={error} />}
          <Button
            label="Sign in"
            variant="primary"
            size="lg"
            width="100%"
            isLoading={busy}
            onClick={() => (username.trim() && password ? run(() => api.loginSupervisor(username, password)) : setError('Enter your username and password.'))}
          />
          <Button label="Back" variant="ghost" width="100%" icon={<ArrowLeft size={16} />} onClick={() => go('start')} />
        </VStack>
      )}

      <span className="tag">Astryx trial · compare with /login</span>
    </main>
  )
}
