import { Area, AreaChart, CartesianGrid, Pie, PieChart, ResponsiveContainer, Sector, Tooltip, XAxis, YAxis, type PieSectorShapeProps } from 'recharts'
import { t } from '@/lib/i18n'
import { cn, sharePercents } from '@/lib/utils'

/** One colour per meaning, the same in every chart. Checked for colour-blind readers in the order used. */
export const CHART = {
  cleaned: '#009e73',
  open: '#ff9900',
  failed: '#c4314b',
  cancelled: '#8a929c',
  ink: '#161d26',
  line: '#e3e5e8',
  muted: '#545b64',
}

export interface Slice {
  label: string
  value: number
  color: string
  /** Small text under the label. */
  note?: string
}

const tooltipBox = 'rounded-xl bg-white px-3 py-2 text-sm shadow-lg ring-1 ring-line'

const Swatch = ({ color }: { color: string }) => <span className="size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: color }} aria-hidden />

/** A pie with a hole. The list beside it gives every share and count, so nothing depends on hovering. */
export function Donut({ slices, center, centerLabel, className }: { slices: Slice[]; center?: string; centerLabel?: string; className?: string }) {
  const percents = sharePercents(slices.map((s) => s.value))
  const data = slices.map((s, i) => ({ ...s, percent: percents[i]! })).filter((s) => s.value > 0)
  return (
    <div className={cn('flex flex-col items-center gap-5 sm:flex-row', className)}>
      <div className="relative size-44 shrink-0" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart accessibilityLayer={false}>
            <Pie
              data={data}
              dataKey="value"
              nameKey="label"
              innerRadius="66%"
              outerRadius="100%"
              startAngle={90}
              endAngle={-270}
              paddingAngle={data.length > 1 ? 1.5 : 0}
              stroke="none"
              shape={(p: PieSectorShapeProps) => <Sector {...p} fill={(p.payload as Slice).color} cornerRadius={3} />}
            />
            <Tooltip
              wrapperStyle={{ zIndex: 10 }}
              content={({ active, payload }) => {
                const s = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined
                return s ? (
                  <div className={cn(tooltipBox, 'flex items-center gap-2 whitespace-nowrap')}>
                    <Swatch color={s.color} />
                    {s.label} <b>{s.percent}%</b>
                  </div>
                ) : null
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        {center && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-4xl font-extrabold tracking-tight">{center}</span>
            <span className="text-sm text-muted">{centerLabel}</span>
          </div>
        )}
      </div>
      <ul className="w-full min-w-0 flex-1 space-y-2.5">
        {slices.map((s, i) => (
          <li key={s.label} className="flex items-center gap-2.5 text-sm">
            <Swatch color={s.color} />
            <span className="min-w-0 flex-1">
              {s.label}
              {s.note && <span className="block text-xs text-muted">{s.note}</span>}
            </span>
            <span className="tabular-nums text-muted">{s.value}</span>
            <span className="w-11 text-right font-bold tabular-nums">{percents[i]}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export interface TrendPoint {
  label: string
  /** The full day or week, for the hover box. */
  title: string
  requests: number
  cleaned: number
}

/** Requests and how many of them got cleaned, over the picked dates. */
export function Trend({ points, caption }: { points: TrendPoint[]; caption: string }) {
  const series = [
    { key: 'requests', label: t('Requests'), color: CHART.ink },
    { key: 'cleaned', label: t('Cleaned'), color: CHART.cleaned },
  ] as const
  return (
    <div>
      <div className="flex gap-4 text-sm">
        {series.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <Swatch color={s.color} />
            {s.label}
          </span>
        ))}
      </div>
      <div className="mt-3 h-52" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 6, right: 8, bottom: 0, left: 0 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke={CHART.line} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={28} tickMargin={8} tick={{ fontSize: 12, fill: CHART.muted }} />
            <YAxis allowDecimals={false} width={30} tickLine={false} axisLine={false} tickCount={4} tick={{ fontSize: 12, fill: CHART.muted }} />
            <Tooltip
              cursor={{ stroke: CHART.muted, strokeWidth: 1 }}
              content={({ active, payload }) => {
                const p = active ? (payload?.[0]?.payload as TrendPoint | undefined) : undefined
                return p ? (
                  <div className={tooltipBox}>
                    <div className="mb-1 font-semibold">{p.title}</div>
                    {series.map((s) => (
                      <div key={s.key} className="flex items-center gap-2">
                        <Swatch color={s.color} />
                        <span className="flex-1 pr-3">{s.label}</span>
                        <b className="tabular-nums">{p[s.key]}</b>
                      </div>
                    ))}
                  </div>
                ) : null
              }}
            />
            {series.map((s) => (
              <Area key={s.key} type="monotone" dataKey={s.key} stroke={s.color} strokeWidth={2} fill={s.color} fillOpacity={s.key === 'cleaned' ? 0.14 : 0.05} dot={false} activeDot={{ r: 4, stroke: '#fff', strokeWidth: 2 }} />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {/* A table ignores sr-only's 1px width, and long Tamil words made the page wider than a phone. */}
      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">{t('Date')}</th>
              {series.map((s) => <th key={s.key} scope="col">{s.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.title}>
                <th scope="row">{p.title}</th>
                <td>{p.requests}</td>
                <td>{p.cleaned}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** One full-width bar split into shares. Its numbers are read out through `label`. */
export function ShareBar({ slices, label }: { slices: Slice[]; label: string }) {
  return (
    <span role="img" aria-label={label} title={label} className="flex h-4 w-full gap-0.5 overflow-hidden rounded-full bg-sand">
      {slices.filter((s) => s.value > 0).map((s) => (
        <span key={s.label} className="h-full" style={{ flexGrow: s.value, flexBasis: 0, backgroundColor: s.color }} />
      ))}
    </span>
  )
}

export function Legend({ slices }: { slices: Slice[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {slices.map((s) => (
        <span key={s.label} className="flex items-center gap-1.5">
          <Swatch color={s.color} />
          {s.label}
        </span>
      ))}
    </div>
  )
}
