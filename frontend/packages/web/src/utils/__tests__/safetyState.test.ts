import { describe, it, expect, beforeEach } from 'vitest'
import { clearStoredSessionCrisis, isBlockingCrisis, loadSessionCrisis, mergeCrisis, saveSessionCrisis, toCrisisLevel } from '../safetyState'
import type { SafetyInfo } from '@/types'

const safety = (country: string | null): SafetyInfo => ({
  level: 'RISK',
  category: 'self_harm',
  hold: true,
  resources: { country, crisisLines: [], emergency: [], directoryUrl: 'https://findahelpline.com/', emergencyHint: 'x' },
})

describe('toCrisisLevel', () => {
  it.each(['ninguno', 'bajo', 'medio', 'alto', 'critico'])('accepts %s', (level) => {
    expect(toCrisisLevel(level)).toBe(level)
  })

  it.each([['IMMINENT'], ['alto '], [''], [undefined], [null], [3], [{}]])('ignores %p', (value) => {
    expect(toCrisisLevel(value)).toBeNull()
  })
})

describe('isBlockingCrisis', () => {
  it('is true only for the levels that come with a safety reply', () => {
    expect(isBlockingCrisis('critico')).toBe(true)
    expect(isBlockingCrisis('alto')).toBe(true)
    expect(['medio', 'bajo', 'ninguno', null, undefined].map((l) => isBlockingCrisis(l as never))).toEqual([false, false, false, false, false])
  })
})

describe('mergeCrisis', () => {
  it('takes the incoming state when there is none yet', () => {
    expect(mergeCrisis(undefined, { level: 'medio' })).toEqual({ level: 'medio', safety: undefined })
  })

  it('never lowers the level within a session and keeps the earlier resources', () => {
    const merged = mergeCrisis({ level: 'alto', safety: safety('PE') }, { level: 'medio' })
    expect(merged.level).toBe('alto')
    expect(merged.safety?.resources.country).toBe('PE')
  })

  it('raises the level and replaces the resources with the newer ones', () => {
    const merged = mergeCrisis({ level: 'alto', safety: safety('PE') }, { level: 'critico', safety: safety('MX') })
    expect(merged.level).toBe('critico')
    expect(merged.safety?.resources.country).toBe('MX')
  })
})

describe('tab storage of the safety state', () => {
  beforeEach(() => sessionStorage.clear())

  it('round-trips the state of one session', () => {
    saveSessionCrisis('s1', { level: 'critico', safety: safety('CL') })
    expect(loadSessionCrisis('s1')).toEqual({ level: 'critico', safety: safety('CL') })
    expect(loadSessionCrisis('s2')).toBeNull()
  })

  it('ignores anything stored that is not a known state', () => {
    sessionStorage.setItem('safety_bad', '{"level":"IMMINENT"}')
    sessionStorage.setItem('safety_broken', '{not json')
    expect(loadSessionCrisis('bad')).toBeNull()
    expect(loadSessionCrisis('broken')).toBeNull()
  })

  it('is cleared for every session at once (logout)', () => {
    saveSessionCrisis('a', { level: 'alto' })
    saveSessionCrisis('b', { level: 'critico' })
    sessionStorage.setItem('unrelated', '1')
    clearStoredSessionCrisis()
    expect(loadSessionCrisis('a')).toBeNull()
    expect(loadSessionCrisis('b')).toBeNull()
    expect(sessionStorage.getItem('unrelated')).toBe('1')
  })
})
