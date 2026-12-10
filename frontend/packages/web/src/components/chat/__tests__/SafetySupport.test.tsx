import { describe, it, expect, vi } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import SafetySupport from '../SafetySupport'
import type { SafetyResources } from '@/types'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    // Shows the key itself, so the tests check which text is used rather than its wording.
    t: (key: string) => key,
  }),
}))

const peru: SafetyResources = {
  country: 'PE',
  crisisLines: [
    { name: 'Línea 113', phone: '113', tel: '113', instructions: 'Elige la opción de salud mental', hours: '24/7', channels: ['voice'] },
  ],
  emergency: [{ name: 'SAMU', phone: '106', tel: '106' }],
  directoryUrl: 'https://findahelpline.com/',
  emergencyHint: 'Llama al número de emergencias de tu país.',
}

const unknownCountry: SafetyResources = {
  country: null,
  crisisLines: [],
  emergency: [],
  directoryUrl: 'https://findahelpline.com/',
  emergencyHint: 'Llama al número de emergencias de tu país.',
}

describe('SafetySupport for IMMINENT (critico)', () => {
  it('shows an emergency block that is an alert, stays in view and has no way to close it', () => {
    render(<SafetySupport level="critico" resources={peru} />)

    const block = screen.getByRole('alert')
    expect(block.getAttribute('data-testid')).toBe('safety-emergency-block')
    expect(block.className).toContain('sticky')
    expect(block.textContent).toContain('safety.imminent.title')
    // The only control is the one that opens the details: nothing removes the block or its numbers.
    const buttons = within(block).getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('data-testid'))).toEqual(['safety-emergency-toggle'])
  })

  it('is compact by default: the numbers to call are on screen, the long details are not', () => {
    render(<SafetySupport level="critico" resources={peru} />)

    const quick = screen.getByTestId('safety-quick-calls')
    expect(within(quick).getByRole('link', { name: /106/ }).getAttribute('href')).toBe('tel:106')
    expect(within(quick).getByRole('link', { name: /113/ }).getAttribute('href')).toBe('tel:113')
    expect(screen.queryByTestId('safety-emergency-details')).toBeNull()
    expect(screen.queryByText('Elige la opción de salud mental')).toBeNull()
    expect(screen.getByTestId('safety-emergency-block').className).toContain('max-h-')
  })

  it('opens and closes the details, and the numbers stay visible either way', () => {
    render(<SafetySupport level="critico" resources={peru} />)
    const toggle = screen.getByTestId('safety-emergency-toggle')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByTestId('safety-emergency-details').textContent).toContain('Elige la opción de salud mental')
    expect(screen.getByTestId('safety-quick-calls')).toBeTruthy()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('safety-emergency-details')).toBeNull()
    expect(screen.getByTestId('safety-quick-calls')).toBeTruthy()
  })

  it('lists emergency numbers and help lines as phone links once the details are open', () => {
    render(<SafetySupport level="critico" resources={peru} />)
    fireEvent.click(screen.getByTestId('safety-emergency-toggle'))

    const emergency = screen.getByTestId('safety-emergency-numbers')
    expect(within(emergency).getByRole('link', { name: /106/ }).getAttribute('href')).toBe('tel:106')
    const lines = screen.getByTestId('safety-help-lines')
    expect(within(lines).getByRole('link', { name: /113/ }).getAttribute('href')).toBe('tel:113')
    expect(lines.textContent).toContain('Elige la opción de salud mental')
  })
})

describe('SafetySupport for RISK (alto)', () => {
  it('shows a card with the help lines, open by default, that can be folded away', () => {
    render(<SafetySupport level="alto" resources={peru} />)

    const card = screen.getByTestId('safety-risk-card') as HTMLDetailsElement
    expect(card.tagName).toBe('DETAILS')
    expect(card.open).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(within(card).getByRole('link', { name: /113/ }).getAttribute('href')).toBe('tel:113')
  })
})

describe('resources the server could not resolve', () => {
  it.each(['critico', 'alto'] as const)('%s: unknown country shows the directory and the emergency hint, with no numbers', (level) => {
    const { container } = render(<SafetySupport level={level} resources={unknownCountry} />)

    expect(container.textContent).toContain('Llama al número de emergencias de tu país.')
    expect(screen.getByRole('link', { name: 'findahelpline.com' }).getAttribute('href')).toBe('https://findahelpline.com/')
    expect(container.querySelector('a[href^="tel:"]')).toBeNull()
    expect(container.textContent).not.toMatch(/\d/)
  })

  it.each(['critico', 'alto'] as const)('%s: without resources it falls back to generic guidance, never a number', (level) => {
    const { container } = render(<SafetySupport level={level} resources={null} />)

    expect(container.textContent).toContain('safety.contactEmergency')
    expect(container.querySelector('a[href^="tel:"]')).toBeNull()
    expect(screen.getByRole('link', { name: 'findahelpline.com' })).toBeTruthy()
  })
})

describe('links', () => {
  it('only builds phone links from digits, plus, star and hash', () => {
    const resources: SafetyResources = {
      ...peru,
      emergency: [{ name: 'Raro', phone: '911', tel: 'javascript:alert(1)' }],
      crisisLines: [{ name: 'Con asterisco', phone: '*4141', tel: '*4141', instructions: 'x', hours: '24/7', channels: [] }],
    }
    const { container } = render(<SafetySupport level="critico" resources={resources} />)

    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'))
    expect(hrefs).toContain('tel:*4141')
    expect(hrefs.some((h) => h?.includes('javascript'))).toBe(false)
  })

  it('only links web addresses that are https, and opens them safely', () => {
    const resources: SafetyResources = {
      ...peru,
      directoryUrl: 'javascript:alert(1)',
      crisisLines: [
        { name: 'Chat', phone: '988', tel: '988', instructions: 'x', hours: '24/7', channels: ['chat'], chatUrl: 'https://988lifeline.org/chat/' },
        { name: 'Chat malo', phone: '1', tel: '1', instructions: 'x', hours: '24/7', channels: [], chatUrl: 'http://insecure.example' },
      ],
    }
    const { container } = render(<SafetySupport level="alto" resources={resources} />)

    const links = Array.from(container.querySelectorAll('a')).filter((a) => !a.getAttribute('href')?.startsWith('tel:'))
    const hrefs = links.map((a) => a.getAttribute('href'))
    expect(hrefs).toContain('https://988lifeline.org/chat/')
    expect(hrefs).toContain('https://findahelpline.com/') // unsafe directory replaced by the known one
    expect(hrefs.some((h) => h?.startsWith('http://') || h?.includes('javascript'))).toBe(false)
    links.forEach((a) => expect(a.getAttribute('rel')).toBe('noopener noreferrer'))
  })

  it('shows the text-message option when a line has one', () => {
    const resources: SafetyResources = {
      ...peru,
      crisisLines: [{ name: '988', phone: '988', tel: '988', instructions: 'x', hours: '24/7', channels: ['sms'], sms: { number: '988', body: 'AYUDA' } }],
    }
    render(<SafetySupport level="alto" resources={resources} />)
    expect(screen.getByTestId('safety-help-lines').textContent).toContain('safety.textTo')
  })
})
