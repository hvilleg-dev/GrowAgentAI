import { describe, it, expect } from 'vitest'
import es from '../es/translation.json'
import en from '../en/translation.json'

const placeholders: Record<string, string[]> = {
  rateLimited: ['{{wait}}'],
  limitReached: ['{{wait}}'],
  messageTooLong: ['{{max}}'],
  charCount: ['{{used}}', '{{max}}'],
}

describe.each([
  ['es', es],
  ['en', en],
])('%s translation of the chat limits', (_language, translation) => {
  it.each(Object.entries(placeholders))('has chat.%s with its placeholders', (key, expected) => {
    const text = (translation as any).chat?.[key]
    expect(typeof text).toBe('string')
    expect(text.length).toBeGreaterThan(5)
    for (const placeholder of expected) expect(text).toContain(placeholder)
  })
})
