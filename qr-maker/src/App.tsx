import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, Check, Download, FileUp, Loader2, LogOut, Printer, QrCode, RotateCcw, Trash2 } from 'lucide-react'
import { api, type Block, type Me, type StudentRow } from './api'
import { matchBlock, parseAllotment } from './parse'
import { claimUrl, qrSvg, slipPng } from './qr'

interface Row extends StudentRow {
  key: string
  source: string
  code?: string
  problem?: string
}

const PROBLEMS: Record<string, string> = {
  MISSING_FIELDS: 'Fill in every field.',
  BAD_EMAIL: 'Check the email.',
  ROOM_NOT_FOUND: 'This room is not in CleanVIT yet. Add it on the Import page first.',
}

export default function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  useEffect(() => {
    void api.me().then(setMe)
  }, [])

  if (me === undefined) {
    return (
      <div className="grid min-h-dvh place-items-center text-muted">
        <Loader2 className="size-6 animate-spin" aria-label="Loading" />
      </div>
    )
  }
  return me ? <Maker me={me} onSignOut={() => void api.logout().then(() => setMe(null))} /> : <SignIn onDone={setMe} />
}

function Header({ right }: { right?: React.ReactNode }) {
  return (
    <header className="no-print flex items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <img src="/logo.png" alt="" className="size-10 rounded-xl" />
        <div>
          <div className="text-lg font-extrabold leading-tight">
            Clean<span className="text-coral-500">VIT</span> QR maker
          </div>
          <div className="text-sm text-muted">Hostel allotment letters to QR codes</div>
        </div>
      </div>
      {right}
    </header>
  )
}

function SignIn({ onDone }: { onDone: (me: Me) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      onDone(await api.login(username, password))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <main className="mx-auto max-w-md px-6 py-10">
      <Header />
      <form onSubmit={submit} className="mt-10 rounded-3xl bg-white p-6 shadow-sm ring-1 ring-line">
        <h1 className="text-2xl font-extrabold">Sign in</h1>
        <p className="mt-1 text-sm text-muted">Use the MH Director account from CleanVIT. Only the Director can make allotment QR codes.</p>
        <label className="mt-6 block text-sm font-semibold" htmlFor="u">Username</label>
        <input id="u" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} className="mt-2 h-12 w-full rounded-2xl bg-sand px-4 ring-1 ring-line" />
        <label className="mt-4 block text-sm font-semibold" htmlFor="p">Password</label>
        <input id="p" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="mt-2 h-12 w-full rounded-2xl bg-sand px-4 ring-1 ring-line" />
        {error && <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p>}
        <button disabled={busy || !username || !password} className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-coral-500 font-bold text-white disabled:opacity-50">
          {busy && <Loader2 className="size-5 animate-spin" />} Sign in
        </button>
      </form>
    </main>
  )
}

function Maker({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [blocks, setBlocks] = useState<Block[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [reading, setReading] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void api.blocks().then(setBlocks).catch(() => setError("Couldn't load the hostel blocks. Refresh the page."))
  }, [])

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setError('')
    const { pdfPages } = await import('./pdf')
    const found: Row[] = []
    for (const file of Array.from(files)) {
      if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        setError(`${file.name} is not a PDF.`)
        continue
      }
      setReading(file.name)
      try {
        const pages = await pdfPages(file)
        // A file can hold one letter or many (one per page); a page with no reg no continues the letter before it.
        const groups: { text: string; pages: number[] }[] = []
        pages.forEach((text, i) => {
          const reg = parseAllotment(text).regNo
          const last = groups[groups.length - 1]
          if (last && (!reg || parseAllotment(last.text).regNo === reg)) {
            last.text += '\n' + text
            last.pages.push(i + 1)
          } else groups.push({ text, pages: [i + 1] })
        })
        if (!pages.join('').trim()) setError(`${file.name} has no text in it (a scanned photo?). Type the details in by hand.`)
        for (const g of groups) {
          const p = parseAllotment(g.text)
          found.push({
            ...p,
            block: matchBlock(p.block, blocks) || p.block,
            key: crypto.randomUUID(),
            source: groups.length > 1 ? `${file.name}, page ${g.pages.join('–')}` : file.name,
          })
        }
      } catch {
        setError(`Couldn't read ${file.name}. Is it a real PDF?`)
      }
    }
    setReading('')
    setRows((r) => [...r, ...found])
    if (fileRef.current) fileRef.current.value = ''
  }

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch, code: undefined, problem: undefined } : r)))

  const make = async () => {
    setBusy(true)
    setError('')
    try {
      const todo = rows.filter((r) => !r.code)
      const results = await api.makeCodes(todo.map(({ regNo, email, name, block, room }) => ({ regNo, email, name, block, room })))
      const byKey = new Map(todo.map((r, i) => [r.key, results[i]]))
      setRows((rs) => rs.map((r) => {
        const res = byKey.get(r.key)
        return res ? { ...r, code: res.code ?? undefined, problem: res.problem ? PROBLEMS[res.problem] : undefined } : r
      }))
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }

  const ready = rows.filter((r) => r.code)
  const waiting = rows.filter((r) => !r.code)

  return (
    <main className="mx-auto max-w-5xl px-5 py-8">
      <Header
        right={
          <button onClick={onSignOut} className="flex h-10 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-muted ring-1 ring-line">
            <LogOut className="size-4" /> <span className="hidden sm:inline">{me.name}</span> Sign out
          </button>
        }
      />

      <section className="no-print mt-8">
        <button
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            void addFiles(e.dataTransfer.files)
          }}
          className="flex w-full flex-col items-center gap-2 rounded-3xl border-2 border-dashed border-coral-500/40 bg-white px-6 py-10 text-center transition hover:bg-coral-50"
        >
          {reading ? <Loader2 className="size-8 animate-spin text-coral-500" /> : <FileUp className="size-8 text-coral-500" />}
          <span className="text-lg font-bold">{reading ? `Reading ${reading}…` : 'Upload allotment letters (PDF)'}</span>
          <span className="text-sm text-muted">One letter per file, or one big PDF with a letter on each page. The PDF stays on this computer; only the details are sent.</span>
        </button>
        <input ref={fileRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => void addFiles(e.target.files)} />
        {error && <p role="alert" className="mt-4 flex items-start gap-2 rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{error}</p>}
      </section>

      {waiting.length > 0 && (
        <section className="no-print mt-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold">Check the details</h2>
              <p className="text-sm text-muted">Read from the PDF. Fix anything that's wrong. The student must sign in to CleanVIT with this exact email.</p>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setRows((r) => [...r, { key: crypto.randomUUID(), source: 'Typed in', regNo: '', email: '', name: '', block: '', room: '' }])} className="h-11 rounded-full bg-white px-4 text-sm font-semibold ring-1 ring-line">
                Add by hand
              </button>
              <button onClick={() => void make()} disabled={busy} className="flex h-11 items-center gap-2 rounded-full bg-coral-500 px-5 text-sm font-bold text-white disabled:opacity-50">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <QrCode className="size-4" />} Make {waiting.length} QR code{waiting.length === 1 ? '' : 's'}
              </button>
            </div>
          </div>
          <ul className="mt-4 space-y-3">
            {waiting.map((r) => (
              <li key={r.key} className={`rounded-3xl bg-white p-4 ring-1 ${r.problem ? 'ring-red-300' : 'ring-line'}`}>
                <div className="mb-3 flex items-center justify-between gap-2 text-xs text-muted">
                  <span className="truncate">{r.source}</span>
                  <button onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label="Remove" className="grid size-8 place-items-center rounded-full hover:bg-sand">
                    <Trash2 className="size-4" />
                  </button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.3fr_1fr_1.6fr_1fr_0.7fr]">
                  <Field label="Name" value={r.name} onChange={(v) => update(r.key, { name: v })} />
                  <Field label="Reg no" value={r.regNo} onChange={(v) => update(r.key, { regNo: v.toUpperCase() })} placeholder="22BCE1234" />
                  <Field label="VIT email" value={r.email} onChange={(v) => update(r.key, { email: v.trim() })} placeholder="name@vitstudent.ac.in" />
                  <label className="block">
                    <span className="text-xs font-semibold text-muted">Block</span>
                    <select value={blocks.some((b) => b.name === r.block) ? r.block : ''} onChange={(e) => update(r.key, { block: e.target.value })} className={`mt-1 h-11 w-full rounded-xl bg-sand px-3 ring-1 ${r.block && !blocks.some((b) => b.name === r.block) ? 'ring-amber-400' : 'ring-line'}`}>
                      <option value="">{r.block ? `"${r.block}"? Pick one` : 'Pick'}</option>
                      {blocks.map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
                    </select>
                  </label>
                  <Field label="Room" value={r.room} onChange={(v) => update(r.key, { room: v.trim() })} placeholder="418" />
                </div>
                {r.problem && <p className="mt-3 text-sm font-medium text-red-700">{r.problem}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {ready.length > 0 && (
        <section className="mt-10">
          <div className="no-print flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold">QR codes</h2>
              <p className="text-sm text-muted">Print them, or download one and send it to the student. They scan it in CleanVIT (Profile → Scan allotment QR) or with the phone camera.</p>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setRows([])} className="flex h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold ring-1 ring-line">
                <RotateCcw className="size-4" /> Start over
              </button>
              <button onClick={() => window.print()} className="flex h-11 items-center gap-2 rounded-full bg-coral-500 px-5 text-sm font-bold text-white">
                <Printer className="size-4" /> Print all
              </button>
            </div>
          </div>
          <ul className="slips mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {ready.map((r) => <Slip key={r.key} row={r} />)}
          </ul>
        </section>
      )}

      {rows.length === 0 && !reading && (
        <ol className="no-print mt-10 grid gap-4 sm:grid-cols-3">
          {[
            ['Upload', 'Drop the allotment PDFs. The details are read out on this computer.'],
            ['Check', 'Fix any field that came out wrong, then make the QR codes.'],
            ['Hand out', 'Print or send each QR. The student scans it once in CleanVIT and their room is set.'],
          ].map(([t, d], i) => (
            <li key={t} className="rounded-3xl bg-white p-5 ring-1 ring-line">
              <span className="grid size-8 place-items-center rounded-full bg-coral-50 font-bold text-coral-600">{i + 1}</span>
              <div className="mt-3 font-bold">{t}</div>
              <p className="mt-1 text-sm text-muted">{d}</p>
            </li>
          ))}
        </ol>
      )}
    </main>
  )
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="block min-w-0">
      <span className="text-xs font-semibold text-muted">{label}</span>
      <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={`mt-1 h-11 w-full rounded-xl bg-sand px-3 ring-1 ${value ? 'ring-line' : 'ring-amber-400'}`} />
    </label>
  )
}

function Slip({ row }: { row: Row }) {
  const url = claimUrl(row.code!)
  const [saved, setSaved] = useState(false)
  const download = async () => {
    const blob = await slipPng(url, [row.name, `${row.regNo} · ${row.block}, room ${row.room}`, 'Scan in the CleanVIT app'])
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `CleanVIT-allotment-${row.regNo}.png`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    setSaved(true)
  }
  return (
    <li className="slip flex flex-col items-center rounded-3xl bg-white p-5 text-center shadow-sm ring-1 ring-line">
      <div className="text-xs font-bold uppercase tracking-wide text-coral-600">CleanVIT room allotment</div>
      <div className="mt-3 w-full max-w-[220px]" dangerouslySetInnerHTML={{ __html: qrSvg(url) }} role="img" aria-label={`QR code for ${row.name}`} />
      <div className="mt-3 font-extrabold">{row.name}</div>
      <div className="text-sm text-muted">{row.regNo}</div>
      <div className="mt-1 text-sm font-semibold">{row.block}, room {row.room}</div>
      <p className="mt-2 text-xs text-muted">Open CleanVIT → Profile → Scan allotment QR. Only works for {row.email}.</p>
      <button onClick={() => void download()} className="no-print mt-4 flex h-10 items-center gap-2 rounded-full bg-sand px-4 text-sm font-semibold ring-1 ring-line">
        {saved ? <Check className="size-4 text-emerald-600" /> : <Download className="size-4" />} Download image
      </button>
    </li>
  )
}
