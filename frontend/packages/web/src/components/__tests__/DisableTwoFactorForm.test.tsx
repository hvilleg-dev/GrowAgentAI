import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import DisableTwoFactorForm from '../DisableTwoFactorForm'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function setup(props: Partial<React.ComponentProps<typeof DisableTwoFactorForm>> = {}) {
  const onSubmit = vi.fn()
  const onCancel = vi.fn()
  render(<DisableTwoFactorForm isSubmitting={false} onSubmit={onSubmit} onCancel={onCancel} {...props} />)
  const password = screen.getByPlaceholderText('profile.currentPassword') as HTMLInputElement
  const code = screen.getByLabelText('profile.twoFactorCode') as HTMLInputElement
  const submit = screen.getByRole('button', { name: /^profile\.disable2FA(Confirm|Disabling)$/ }) as HTMLButtonElement
  return { onSubmit, onCancel, password, code, submit }
}

describe('DisableTwoFactorForm', () => {
  it('cannot be submitted until both the password and a 6-digit code are entered', () => {
    const { password, code, submit } = setup()
    expect(submit).toBeDisabled()

    fireEvent.change(password, { target: { value: 'my-password' } })
    expect(submit).toBeDisabled()

    fireEvent.change(code, { target: { value: '12345' } })
    expect(submit).toBeDisabled()

    fireEvent.change(code, { target: { value: '123456' } })
    expect(submit).toBeEnabled()
  })

  it('a code alone is not enough', () => {
    const { code, submit, onSubmit } = setup()
    fireEvent.change(code, { target: { value: '123456' } })
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.closest('form') as HTMLFormElement)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('submits the password and the code together', () => {
    const { password, code, submit, onSubmit } = setup()
    fireEvent.change(password, { target: { value: 'my-password' } })
    fireEvent.change(code, { target: { value: '654321' } })
    fireEvent.click(submit)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith({ currentPassword: 'my-password', code: '654321' })
  })

  it('keeps only digits, at most six', () => {
    const { code } = setup()
    fireEvent.change(code, { target: { value: '12a3-45678' } })
    expect(code.value).toBe('123456')
  })

  it('shows the error it is given as an alert', () => {
    setup({ error: 'wrong password' })
    expect(screen.getByRole('alert')).toHaveTextContent('wrong password')
  })

  it('locks the form while a request is in flight', () => {
    const { password, code, submit, onSubmit } = setup({ isSubmitting: true })
    expect(password).toBeDisabled()
    expect(code).toBeDisabled()
    expect(submit).toBeDisabled()
    expect(submit).toHaveTextContent('profile.disable2FADisabling')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('cancel calls onCancel without submitting', () => {
    const { onCancel, onSubmit } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
