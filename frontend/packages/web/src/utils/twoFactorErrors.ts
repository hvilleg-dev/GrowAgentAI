/**
 * Translation key for the message to show when POST /api/auth/disable-2fa fails. The backend
 * says which credential was refused through `code`; a 429 means the attempt limit was reached.
 */
export function disableTwoFactorErrorKey(error: unknown): string {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response
  if (response?.data?.code === 'INVALID_PASSWORD') return 'profile.disable2FAWrongPassword'
  if (response?.data?.code === 'INVALID_2FA_CODE') return 'profile.disable2FAWrongCode'
  if (response?.status === 429) return 'profile.disable2FATooManyAttempts'
  return 'profile.disable2FAFailed'
}
