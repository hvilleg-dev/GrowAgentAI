import { describe, it, expect, beforeEach, vi } from 'vitest'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { apiClient } from '../apiClient'

/** Makes every request fail with `status`, as the server would answer it. */
function failWith(status: number, data: Record<string, unknown> = {}) {
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    throw new AxiosError('failed', 'ERR_BAD_REQUEST', config, null, {
      status,
      statusText: '',
      data,
      headers: {},
      config,
    })
  }
}

describe('apiClient 401 handling', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('token', 'session-token')
    localStorage.setItem('user', '{}')
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('ends the session when a protected request answers 401', async () => {
    failWith(401, { code: 'INVALID_TOKEN' })
    await expect(apiClient.get('/api/sessions/usuario/u1')).rejects.toBeTruthy()
    expect(localStorage.getItem('token')).toBeNull()
  })

  it.each([
    ['login', '/api/auth/login'],
    ['verify-2fa', '/api/auth/verify-2fa'],
    ['disable-2fa', '/api/auth/disable-2fa'],
    ['change-password', '/api/auth/change-password'],
  ])('keeps the session when %s refuses a credential', async (_name, url) => {
    failWith(401, { code: 'INVALID_PASSWORD' })
    await expect(apiClient.post(url, {})).rejects.toBeTruthy()
    expect(localStorage.getItem('token')).toBe('session-token')
  })
})
