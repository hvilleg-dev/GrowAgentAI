import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import MessageBubble from '../MessageBubble'
import type { Message } from '@/types'

const assistantMessage = (crisisLevel?: Message['crisisLevel']): Message => ({
  id: 'm1',
  role: 'assistant',
  content: 'Estoy aquí contigo.',
  timestamp: '2026-12-09T23:00:00.000Z',
  crisisLevel,
})

describe('MessageBubble', () => {
  it('shows the text of the message', () => {
    render(<MessageBubble message={assistantMessage()} />)
    expect(screen.getByText('Estoy aquí contigo.')).toBeInTheDocument()
  })

  it.each(['critico', 'alto', 'medio', 'bajo', 'ninguno'] as const)(
    'never shows a risk label to the person, even when the message carries the %s level',
    (level) => {
      const { container } = render(<MessageBubble message={assistantMessage(level)} />)

      expect(container.textContent).not.toMatch(/riesgo|risk|crisis/i)
      expect(container.textContent).not.toMatch(/[⚠🚨⚡✓]/u)
      // The only text in the bubble is the message and its time.
      expect(container.querySelectorAll('p')).toHaveLength(2)
    },
  )
})
