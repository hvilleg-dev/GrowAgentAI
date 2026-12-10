import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import PasswordInput from '@/components/PasswordInput'

export interface DeleteAccountCredentials {
  currentPassword: string
  /** Present only when two-factor authentication is on. */
  code?: string
}

interface DeleteAccountFormProps {
  twoFactorEnabled: boolean
  isSubmitting: boolean
  error?: string | null
  onSubmit: (credentials: DeleteAccountCredentials) => void
  onCancel: () => void
}

/**
 * Asks the person to confirm before the account and all its data are erased for good: the current password, a code from
 * the authenticator app when two-factor authentication is on, and an explicit tick. It only collects the values; the
 * caller sends them to the API and reports the outcome through `error`.
 */
export default function DeleteAccountForm({ twoFactorEnabled, isSubmitting, error, onSubmit, onCancel }: DeleteAccountFormProps) {
  const { t } = useTranslation()
  const [currentPassword, setCurrentPassword] = useState('')
  const [code, setCode] = useState('')
  const [understood, setUnderstood] = useState(false)

  const canSubmit = currentPassword.trim().length > 0 && understood && (!twoFactorEnabled || code.length === 6) && !isSubmitting

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSubmit) return
    onSubmit(twoFactorEnabled ? { currentPassword, code } : { currentPassword })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3" aria-label={t('profile.deleteAccountTitle')}>
      <h3 className="font-semibold text-gray-900 dark:text-gray-100">{t('profile.deleteAccountTitle')}</h3>
      <p className="text-sm text-gray-600 dark:text-gray-400">{t('profile.deleteAccountWarning')}</p>

      <PasswordInput
        placeholder={t('profile.currentPassword')}
        aria-label={t('profile.currentPassword')}
        autoComplete="current-password"
        value={currentPassword}
        onChange={(event) => setCurrentPassword(event.target.value)}
        disabled={isSubmitting}
        required
      />

      {twoFactorEnabled && (
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="000000"
          aria-label={t('profile.twoFactorCode')}
          maxLength={6}
          disabled={isSubmitting}
          required
          className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-center text-2xl tracking-widest font-mono dark:bg-gray-700 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
        />
      )}

      <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
        <input type="checkbox" checked={understood} onChange={(event) => setUnderstood(event.target.checked)} disabled={isSubmitting} className="mt-1" />
        <span>{t('profile.deleteAccountUnderstood')}</span>
      </label>

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={!canSubmit}
        className="w-full bg-red-600 text-white py-2 rounded-lg hover:bg-red-700 font-medium disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isSubmitting ? t('profile.deleteAccountDeleting') : t('profile.deleteAccountConfirm')}
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={isSubmitting}
        className="w-full bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 py-2 rounded-lg hover:bg-gray-300 dark:hover:bg-gray-600 disabled:opacity-50"
      >
        {t('common.cancel')}
      </button>
    </form>
  )
}
