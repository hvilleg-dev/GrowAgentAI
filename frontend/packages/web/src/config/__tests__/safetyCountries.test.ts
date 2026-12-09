import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { SAFETY_COUNTRIES, isSafetyCountry } from '../safetyCountries'

// frontend/packages/web/src/config/__tests__ -> repository root
const serverFile = resolve(__dirname, '../../../../../../backend/config/safety_resources.json')

describe('SAFETY_COUNTRIES', () => {
  it('has unique ISO alpha-2 codes', () => {
    expect(new Set(SAFETY_COUNTRIES).size).toBe(SAFETY_COUNTRIES.length)
    SAFETY_COUNTRIES.forEach((code) => expect(code).toMatch(/^[A-Z]{2}$/))
  })

  it('recognises only the countries offered', () => {
    expect(isSafetyCountry('PE')).toBe(true)
    expect(isSafetyCountry('AR')).toBe(false)
    expect(isSafetyCountry('')).toBe(false)
    expect(isSafetyCountry(undefined)).toBe(false)
  })

  // Part of the repository checkout (CI and local runs); skipped when only the web package is present.
  it.skipIf(!existsSync(serverFile))('matches the countries that have validated resources on the server', () => {
    const resources = JSON.parse(readFileSync(serverFile, 'utf-8')) as Record<string, unknown>
    const serverCountries = Object.keys(resources).filter((key) => key !== 'DEFAULT')
    expect([...SAFETY_COUNTRIES].sort()).toEqual(serverCountries.sort())
  })
})
