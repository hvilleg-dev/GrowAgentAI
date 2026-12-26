import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiClient } from '@/services/apiClient'

interface Remembered {
  sessionId: string
  date: string
  result?: string
  step?: string
  when?: string
  learning?: string
}

interface MemoryState {
  enabled: boolean
  available: boolean
  items: Remembered[]
}

const FIELDS = ['result', 'step', 'when', 'learning'] as const

/** The memory between sessions: a switch (off by default), what is kept, and a way to erase it. */
export default function MemorySettings() {
  const { t } = useTranslation()
  const [memory, setMemory] = useState<MemoryState | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    const response = await apiClient.get('/api/auth/memory')
    // Only an answer with the expected shape is shown.
    setMemory(Array.isArray(response.data?.items) ? response.data : null)
  }, [])

  // A server without this feature answers with an error: the card is then simply not shown.
  useEffect(() => {
    load().catch(() => setMemory(null))
  }, [load])

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      await load()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (!memory) return null

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 mb-6">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 h-5 w-5"
          checked={memory.enabled}
          disabled={busy || !memory.available}
          onChange={event => {
            const enabled = event.target.checked
            run(() => apiClient.put('/api/auth/memory', { enabled }))
          }}
        />
        <span>
          <span className="block font-semibold text-gray-900 dark:text-gray-100">{t('memory.title')}</span>
          <span className="block text-sm text-gray-600 dark:text-gray-300">{t('memory.description')}</span>
          {!memory.available && <span className="block text-sm text-gray-500 mt-1">{t('memory.adultsOnly')}</span>}
        </span>
      </label>

      {failed && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {t('memory.failed')}
        </p>
      )}

      {memory.items.length > 0 && (
        <div className="mt-4">
          <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">{t('memory.saved')}</h3>
          <ul className="space-y-2 text-sm text-gray-700 dark:text-gray-300">
            {memory.items.map(item => (
              <li key={item.sessionId} className="rounded-lg bg-gray-50 dark:bg-gray-700 p-3">
                <p className="text-xs text-gray-500 dark:text-gray-400">{item.date}</p>
                {FIELDS.filter(field => item[field]).map(field => (
                  <p key={field}>
                    <span className="font-medium">{t(`memory.${field}`)}:</span> {item[field]}
                  </p>
                ))}
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => apiClient.delete('/api/auth/memory'))}
            className="mt-3 text-sm text-red-600 hover:underline disabled:opacity-50"
          >
            {t('memory.erase')}
          </button>
        </div>
      )}
    </div>
  )
}
