type AccountAction = 'export' | 'delete'

/**
 * The translation key for what went wrong when downloading the data or deleting the account. The server's `code` says
 * which credential was refused; a 429 means a limit was reached; anything else (network, 5xx) gets the generic message.
 */
export function accountActionErrorKey(error: unknown, action: AccountAction): string {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response
  if (response?.status === 429) return action === 'export' ? 'profile.exportTooSoon' : 'profile.deleteAccountTooManyAttempts'
  if (response?.data?.code === 'INVALID_PASSWORD') return 'profile.disable2FAWrongPassword'
  if (response?.data?.code === 'INVALID_2FA_CODE') return 'profile.disable2FAWrongCode'
  return action === 'export' ? 'profile.exportFailed' : 'profile.deleteAccountFailed'
}
