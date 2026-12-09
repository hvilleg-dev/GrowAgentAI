import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import MessageLengthCounter from '../MessageLengthCounter'
import { LENGTH_HINT_FROM, MAX_CHAT_MESSAGE_LENGTH } from '@/utils/chatLimits'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${options.used}/${options.max}` : key),
  }),
}))

describe('MessageLengthCounter', () => {
  it('stays out of the way while the message is short', () => {
    const { container } = render(<MessageLengthCounter length={LENGTH_HINT_FROM - 1} />)
    expect(container.textContent).toBe('')
  })

  it('shows how much of the cap is used once the message gets close to it', () => {
    render(<MessageLengthCounter length={LENGTH_HINT_FROM} />)
    expect(screen.getByText(`chat.charCount ${LENGTH_HINT_FROM}/${MAX_CHAT_MESSAGE_LENGTH}`)).toBeTruthy()
  })

  it('turns red only when the cap is reached', () => {
    const { rerender } = render(<MessageLengthCounter length={MAX_CHAT_MESSAGE_LENGTH - 1} />)
    expect(screen.getByText(/chat.charCount/).className).not.toContain('text-red-600')
    rerender(<MessageLengthCounter length={MAX_CHAT_MESSAGE_LENGTH} />)
    expect(screen.getByText(/chat.charCount/).className).toContain('text-red-600')
  })

  it('is announced politely to screen readers', () => {
    render(<MessageLengthCounter length={MAX_CHAT_MESSAGE_LENGTH} />)
    expect(screen.getByText(`chat.charCount ${MAX_CHAT_MESSAGE_LENGTH}/${MAX_CHAT_MESSAGE_LENGTH}`).getAttribute('aria-live')).toBe('polite')
  })
})
