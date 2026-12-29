import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { t } from './i18n'
import { disablePush, enablePush, pushState } from './push'

const KEY = ['push-state']

/** This phone's notifications: shared, so the home card and the switch always agree. */
export function usePush() {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  // Checked again when the person comes back from their phone's settings.
  const { data: state } = useQuery({ queryKey: KEY, queryFn: pushState, staleTime: 0, refetchOnWindowFocus: 'always' })

  const run = async (job: () => Promise<void>, failed: string) => {
    setBusy(true)
    try {
      await job()
    } catch {
      toast.error(failed)
    } finally {
      await qc.invalidateQueries({ queryKey: KEY })
      setBusy(false)
    }
  }

  const turnOn = () =>
    run(async () => {
      const s = await enablePush()
      if (s === 'on') toast.success(t('Notifications are on'))
      else if (s === 'denied') toast.error(t('Notifications are blocked. Allow them for CleanVIT in your phone settings.'))
    }, t("Couldn't turn on notifications. Try again."))

  const turnOff = () =>
    run(async () => {
      await disablePush()
      toast.success(t('Notifications are off'))
    }, t("Couldn't turn off notifications. Try again."))

  return { state, busy, turnOn, turnOff }
}
