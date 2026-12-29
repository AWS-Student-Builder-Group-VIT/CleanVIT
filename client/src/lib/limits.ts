import { t } from './i18n'

/** The same rules as the server's lib/limits.ts, so a mistake shows before anything is sent. */
export const nameProblem = (name: string) =>
  name.length < 2 || name.length > 60 ? t('Names are 2 to 60 letters long.') : /\d/.test(name) ? t('A name cannot have numbers in it.') : null

export const regNoProblem = (regNo: string) => (/^\d{2}[A-Z]{3}\d{4}$/.test(regNo) ? null : t('Registration numbers look like 23BCE1001.'))

/** VIT's Google accounts carry the number after the name: "NAMAN JAIN 26BDS0003". */
export const regNoInName = (name: string) => /\b\d{2}[A-Z]{3}\d{4}$/i.exec(name.trim())?.[0].toUpperCase() ?? ''

export const empIdProblem = (empId: string) => (/^[A-Za-z0-9-]{3,15}$/.test(empId) ? null : t('Employee ID: 3 to 15 letters, numbers or dashes.'))

export const MAX_BEDS = 20
export const bedsProblem = (beds: string) => (/^\d+$/.test(beds) && Number(beds) >= 1 && Number(beds) <= MAX_BEDS ? null : t('Beds must be a number from 1 to {n}.', { n: MAX_BEDS }))
