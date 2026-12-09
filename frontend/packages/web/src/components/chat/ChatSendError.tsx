import { useTranslation } from 'react-i18next'
import { describeSendError, formatWait, MAX_CHAT_MESSAGE_LENGTH } from '@/utils/chatLimits'

/** A wait longer than this can only be the daily budget: the per-minute ones reset within 60 s. */
const DAILY_BUDGET_FROM_SECONDS = 300

export default function ChatSendError({ error }: { error: unknown }) {
  const { t, i18n } = useTranslation()
  const failure = describeSendError(error)

  let text: string
  if (failure.kind === 'rate-limited') {
    const wait = formatWait(failure.retryAfterSeconds, i18n.language)
    text = failure.retryAfterSeconds > DAILY_BUDGET_FROM_SECONDS ? t('chat.limitReached', { wait }) : t('chat.rateLimited', { wait })
  } else if (failure.kind === 'too-long') {
    text = t('chat.messageTooLong', { max: MAX_CHAT_MESSAGE_LENGTH })
  } else {
    text = t('chat.errorSending')
  }

  return (
    <div className="bg-red-50 text-red-700 text-sm p-2 rounded mb-2" role="alert">
      {text}
    </div>
  )
}
