import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import DeleteAccountForm from '../DeleteAccountForm'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function setup(props: Partial<React.ComponentProps<typeof DeleteAccountForm>> = {}) {
  const onSubmit = vi.fn()
  const onCancel = vi.fn()
  render(<DeleteAccountForm twoFactorEnabled={false} isSubmitting={false} onSubmit={onSubmit} onCancel={onCancel} {...props} />)
  const password = screen.getByPlaceholderText('profile.currentPassword') as HTMLInputElement
  const understood = screen.getByRole('checkbox') as HTMLInputElement
  const submit = screen.getByRole('button', { name: /^profile\.deleteAccount(Confirm|Deleting)$/ }) as HTMLButtonElement
  return { onSubmit, onCancel, password, understood, submit }
}

describe('DeleteAccountForm', () => {
  it('needs the password and the explicit tick before it can be submitted', () => {
    const { password, understood, submit } = setup()
    expect(submit).toBeDisabled()

    fireEvent.change(password, { target: { value: 'my-password' } })
    expect(submit).toBeDisabled()

    fireEvent.click(understood)
    expect(submit).toBeEnabled()
  })

  it('without 2FA it sends only the password', () => {
    const { password, understood, submit, onSubmit } = setup()
    fireEvent.change(password, { target: { value: 'my-password' } })
    fireEvent.click(understood)
    fireEvent.submit(submit.closest('form') as HTMLFormElement)
    expect(onSubmit).toHaveBeenCalledWith({ currentPassword: 'my-password' })
  })

  it('with 2FA it also asks for a 6-digit code and sends it', () => {
    const { password, understood, submit, onSubmit } = setup({ twoFactorEnabled: true })
    const code = screen.getByLabelText('profile.twoFactorCode') as HTMLInputElement
    fireEvent.change(password, { target: { value: 'my-password' } })
    fireEvent.click(understood)
    expect(submit).toBeDisabled()

    fireEvent.change(code, { target: { value: '12345' } })
    expect(submit).toBeDisabled()

    fireEvent.change(code, { target: { value: '123456' } })
    expect(submit).toBeEnabled()
    fireEvent.submit(submit.closest('form') as HTMLFormElement)
    expect(onSubmit).toHaveBeenCalledWith({ currentPassword: 'my-password', code: '123456' })
  })

  it('does not send anything while a request is in flight, and shows the error it is given', () => {
    const { password, understood, submit, onSubmit } = setup({ isSubmitting: true, error: 'profile.deleteAccountFailed' })
    fireEvent.change(password, { target: { value: 'my-password' } })
    fireEvent.click(understood)
    expect(submit).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('profile.deleteAccountFailed')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('cancel calls onCancel', () => {
    const { onCancel } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }))
    expect(onCancel).toHaveBeenCalled()
  })
})
