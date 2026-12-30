// App languages: English (default), Hindi and Tamil.
//
// Text is written in English inside t('…'); the Hindi and Tamil files map that English text to
// its translation. Anything missing falls back to English, so a screen never shows a blank.
// Placeholders look like {room} and are filled from the second argument: t('Room {room}', { room }).
import { createContext, Fragment, useContext, useEffect, useState, type ReactNode } from 'react'
import { hi } from './locales/hi'
import { ta } from './locales/ta'

export type Lang = 'en' | 'hi' | 'ta'

export const LANGUAGES: { code: Lang; label: string; english: string }[] = [
  { code: 'en', label: 'English', english: 'English' },
  { code: 'hi', label: 'हिन्दी', english: 'Hindi' },
  { code: 'ta', label: 'தமிழ்', english: 'Tamil' },
]

const LANG_KEY = 'cleanvit-lang'
const dictionaries: Record<Exclude<Lang, 'en'>, Record<string, string>> = { hi, ta }

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY)
    if (saved === 'en' || saved === 'hi' || saved === 'ta') return saved
  } catch {
    // Storage blocked: use English.
  }
  return 'en'
}

let current: Lang = initialLang()

/** The language in use right now. */
export const currentLang = () => current

/** Locale for dates and times, e.g. "11 Dec" / "11 दिस॰" / "11 டிச.". Digits stay Latin. */
export const dateLocale = () => (current === 'hi' ? 'hi-IN-u-nu-latn' : current === 'ta' ? 'ta-IN-u-nu-latn' : 'en-IN')

/** Translate English text into the current language, filling {placeholders} from vars. */
export function t(text: string, vars?: Record<string, string | number>): string {
  const out = current === 'en' ? text : (dictionaries[current][text] ?? text)
  if (!vars) return out
  return out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
}

const LangContext = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: current, setLang: () => {} })

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(current)

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const setLang = (l: Lang) => {
    current = l
    try {
      localStorage.setItem(LANG_KEY, l)
    } catch {
      // Not remembered, but still switches for this visit.
    }
    setLangState(l)
  }

  // Re-render every screen in the new language. Saved data (requests, sign-in) lives outside
  // React, so nothing is lost; a half-typed form is reset.
  return (
    <LangContext.Provider value={{ lang, setLang }}>
      <Fragment key={lang}>{children}</Fragment>
    </LangContext.Provider>
  )
}

export const useLang = () => useContext(LangContext)

/** "Full room, Washroom (Wing A)" in the current language. Areas are saved in English. */
export const areasLabel = (areas: string[]) => areas.map((a) => (a.startsWith('Corridor Floor ') ? t('Corridor Floor {n}', { n: a.slice(15) }) : t(a))).join(', ')
