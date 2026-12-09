import { describe, it, expect } from 'vitest'
import es from '../es/translation.json'
import en from '../en/translation.json'
import { SAFETY_COUNTRIES } from '@/config/safetyCountries'

type Tree = { [key: string]: string | Tree }

const flatten = (tree: Tree, prefix = ''): Record<string, string> =>
  Object.entries(tree).reduce<Record<string, string>>((acc, [key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof value === 'string' ? { ...acc, [path]: value } : { ...acc, ...flatten(value, path) }
  }, {})

const groups = ['safety', 'country'] as const
const placeholders = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()

describe.each(groups)('%s texts', (group) => {
  const spanish = flatten((es as unknown as Tree)[group] as Tree)
  const english = flatten((en as unknown as Tree)[group] as Tree)

  it('exist in Spanish and in English, under the same keys', () => {
    expect(Object.keys(spanish).sort()).toEqual(Object.keys(english).sort())
    expect(Object.keys(spanish).length).toBeGreaterThan(0)
  })

  it('are real text in both languages, with the same placeholders', () => {
    for (const key of Object.keys(spanish)) {
      expect(spanish[key].trim().length).toBeGreaterThan(1)
      expect(english[key].trim().length).toBeGreaterThan(1)
      expect(placeholders(spanish[key])).toEqual(placeholders(english[key]))
    }
  })

  it('English is not a copy of the Spanish for sentences', () => {
    for (const key of Object.keys(spanish).filter((k) => spanish[k].length > 30)) {
      expect(english[key]).not.toBe(spanish[key])
    }
  })
})

describe('country names', () => {
  it.each(['es', 'en'] as const)('%s has a name for every country offered', (language) => {
    const names = ((language === 'es' ? es : en) as unknown as { country: { names: Record<string, string> } }).country.names
    expect(Object.keys(names).sort()).toEqual([...SAFETY_COUNTRIES].sort())
  })

  it('the crisis level labels exist in both languages', () => {
    for (const translation of [es, en]) {
      const crisis = (translation as unknown as { crisis: Record<string, string> }).crisis
      for (const key of ['lowRisk', 'mediumRisk', 'highRisk', 'criticalRisk', 'noRisk']) {
        expect(typeof crisis[key]).toBe('string')
      }
    }
  })
})
