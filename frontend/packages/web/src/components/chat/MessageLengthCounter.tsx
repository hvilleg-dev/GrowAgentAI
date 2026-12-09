import { useTranslation } from 'react-i18next'
import { LENGTH_HINT_FROM, MAX_CHAT_MESSAGE_LENGTH } from '@/utils/chatLimits'

/** Quiet until the message gets close to the server's cap, then shows how much of it is used. */
export default function MessageLengthCounter({ length }: { length: number }) {
  const { t } = useTranslation()
  const atCap = length >= MAX_CHAT_MESSAGE_LENGTH

  return (
    <p aria-live="polite" className={`text-xs text-right mt-1 ${atCap ? 'text-red-600 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
      {length >= LENGTH_HINT_FROM ? t('chat.charCount', { used: length, max: MAX_CHAT_MESSAGE_LENGTH }) : null}
    </p>
  )
}
