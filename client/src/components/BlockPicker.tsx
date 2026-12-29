import { HOSTELS, hostelOf, isHostel } from '@/lib/blocks'
import { useDirectorBlock } from '@/lib/directorBlock'
import { t } from '@/lib/i18n'
import { useBlocks } from '@/lib/queries'
import { cn } from '@/lib/utils'

/** The Superadmin's block filter: every block, all of MH or LH, or one block. Used on the Overview. */
export function BlockPicker({ className }: { className?: string }) {
  const [picked, setPicked] = useDirectorBlock()
  const blocks = useBlocks().data ?? []
  const hostels = HOSTELS.filter((h) => picked === h || blocks.some((b) => hostelOf(b.name) === h))
  // Once MH or LH is picked, only its own blocks are offered.
  const hostel = isHostel(picked) ? picked : hostelOf(blocks.find((b) => b.id === picked)?.name ?? '')
  const chip = (id: string, label: string, on = picked === id) => (
    <button
      key={id || 'all'}
      type="button"
      aria-pressed={on}
      onClick={() => setPicked(id)}
      className={cn('h-9 shrink-0 rounded-full px-3.5 text-sm font-semibold transition', on ? 'bg-brand-500 text-on-brand' : 'bg-white text-ink ring-1 ring-line hover:bg-brand-50')}
    >
      {label}
    </button>
  )
  const row = '-mx-5 flex gap-2 overflow-x-auto px-5 py-0.5 md:mx-0 md:flex-wrap md:px-0'
  return (
    <div role="group" aria-label={t('Hostel block')} className={cn('space-y-2', className)}>
      {hostels.length > 1 && (
        <div className={row}>
          {chip('', t('All hostels'))}
          {hostels.map((h) => chip(h, h, hostel === h))}
        </div>
      )}
      <div className={row}>
        {hostels.length < 2 && chip('', t('All blocks'))}
        {blocks.filter((b) => hostels.length < 2 || !hostel || hostelOf(b.name) === hostel).map((b) => chip(b.id, b.name))}
      </div>
    </div>
  )
}
