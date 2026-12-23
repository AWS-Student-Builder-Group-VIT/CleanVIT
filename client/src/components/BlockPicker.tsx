import { useDirectorBlock } from '@/lib/directorBlock'
import { t } from '@/lib/i18n'
import { useBlocks } from '@/lib/queries'
import { cn } from '@/lib/utils'

/** The Superadmin's block filter: every block, or one. Shared by Overview and Requests. */
export function BlockPicker({ className }: { className?: string }) {
  const [blockId, setBlockId] = useDirectorBlock()
  const blocks = useBlocks().data ?? []
  const chip = (id: string, label: string) => (
    <button
      key={id || 'all'}
      type="button"
      aria-pressed={blockId === id}
      onClick={() => setBlockId(id)}
      className={cn(
        'h-9 shrink-0 rounded-full px-3.5 text-sm font-semibold transition',
        blockId === id ? 'bg-brand-500 text-white' : 'bg-white text-ink ring-1 ring-line hover:bg-brand-50',
      )}
    >
      {label}
    </button>
  )
  return (
    <div role="group" aria-label={t('Hostel block')} className={cn('-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 md:mx-0 md:flex-wrap md:px-0', className)}>
      {chip('', t('All blocks'))}
      {blocks.map((b) => chip(b.id, b.name))}
    </div>
  )
}
