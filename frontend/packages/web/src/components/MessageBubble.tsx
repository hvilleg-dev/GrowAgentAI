import type { Message } from '@/types'

interface Props {
  message: Message
}

// The risk level of a message is never shown to the person (it is not a label to put on someone who is
// struggling); it stays server-side in the crisis alerts and the logs.
export default function MessageBubble({ message }: Props) {
  const isUser = message.role === 'user'

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-full md:max-w-md px-4 py-3 md:py-2 rounded-lg ${
          isUser
            ? 'bg-indigo-600 text-white'
            : 'bg-white dark:bg-gray-700 dark:text-gray-100 border border-gray-200 dark:border-gray-600 text-gray-900'
        }`}
      >
        <p className="text-base md:text-sm leading-relaxed">{message.content}</p>

        <p className={`text-sm md:text-xs mt-1 ${isUser ? 'text-indigo-100' : 'text-gray-500 dark:text-gray-400'}`}>
          {new Date(message.timestamp).toLocaleTimeString()}
        </p>
      </div>
    </div>
  )
}
