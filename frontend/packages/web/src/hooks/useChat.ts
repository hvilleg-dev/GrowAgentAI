import { useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useDispatch, useSelector, useStore } from 'react-redux'
import { apiClient } from '@/services/apiClient'
import { addMessage, removeSessionMessages, setSessionCrisis, setLoading } from '@/store/slices/chatSlice'
import { loadSessionCrisis, saveSessionCrisis, toCrisisLevel } from '@/utils/safetyState'
import { mergeSessionMessages } from '@/utils/mergeMessages'
import { updateSessionStage } from '@/store/slices/sessionsSlice'
import type { AppDispatch, RootState } from '@/store'
import type { ChatRequest, ChatResponse, Message } from '@/types'

// Phase 4: Message Handling & Validation
const PENDING_MESSAGES_KEY = 'messages_pending'
const DRAFT_KEY = 'draft'

// A failed request must stay an error: swallowing it as "no messages" made the reload after a send
// look like an empty conversation and would have thrown away what the user just typed.
async function fetchChatHistory(sessionId: string): Promise<Message[]> {
  const response = await apiClient.get<Message[]>(`/api/chat/${sessionId}`)
  return response.data
}

export function useChat(sessionId: string) {
  const dispatch = useDispatch<AppDispatch>()
  const queryClient = useQueryClient()
  const store = useStore<RootState>()
  // `messages` holds what was typed in this tab, for every session used since the page loaded.
  const { messages, crisisBySession } = useSelector((state: RootState) => state.chat)
  // The safety state belongs to the selected session only.
  const sessionCrisis = sessionId ? crisisBySession[sessionId] : undefined

  // After a page reload, pick up what this tab already knew about the session.
  useEffect(() => {
    if (!sessionId || crisisBySession[sessionId]) return
    const stored = loadSessionCrisis(sessionId)
    if (stored) dispatch(setSessionCrisis({ sessionId, crisis: stored }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId])
  const { user } = useSelector((state: RootState) => state.auth)
  const { current: currentSession } = useSelector((state: RootState) => state.sessions)

  // Load chat history
  const { data: chatHistory = [], isLoading: isLoadingHistory } = useQuery({
    queryKey: ['chat', sessionId],
    queryFn: () => fetchChatHistory(sessionId),
    enabled: !!sessionId,
    staleTime: 1000 * 60 * 5, // 5 minutes
    gcTime: 1000 * 60 * 10, // 10 minutes (formerly cacheTime)
  })

  // Send message with Phase 4 enhancements
  const sendMessageMutation = useMutation({
    // The session the message is sent to travels with the request, so a reply that arrives after the user
    // switched to another session is still filed under the session it belongs to.
    mutationFn: async ({ message, sessionId: sendTo }: { message: string; sessionId: string }) => {
      // Phase 4: Validate session status from Redux (not cache)
      if (!currentSession || currentSession.status === 'CLOSED') {
        throw new Error('Session ended. Create a new session to continue.')
      }

      const request: ChatRequest = {
        sessionId: sendTo,
        userId: user?.id || '',
        message,
      }

      const response = await apiClient.post<ChatResponse>('/api/chat', request)
      return response.data
    },
    onSuccess: async (response, { sessionId: sentTo }) => {
      const assistantMessage: Message = {
        id: response.id,
        sessionId: sentTo,
        role: 'assistant',
        content: response.content,
        crisisLevel: toCrisisLevel(response.crisisLevel) ?? undefined,
        timestamp: response.timestamp,
      }
      dispatch(addMessage(assistantMessage))
      if (response.etapaActual) {
        dispatch(updateSessionStage({ sessionId: currentSession?.id || sessionId, etapaActual: response.etapaActual }))
      }
      const crisisLevel = toCrisisLevel(response.crisisLevel)
      if (crisisLevel) {
        const crisis = { level: crisisLevel, safety: response.safety }
        dispatch(setSessionCrisis({ sessionId: sentTo, crisis }))
        const merged = store.getState().chat.crisisBySession[sentTo]
        if (merged) saveSessionCrisis(sentTo, merged)
      }

      // Phase 4: Clear draft on successful send
      try {
        localStorage.removeItem(`${DRAFT_KEY}_${sentTo}`)
      } catch (error) {
        console.error('Error clearing draft:', error)
      }

      // The server now stores this whole turn. Reload that session's history and only once it is in hand
      // drop the local copies (they would show the turn twice). If the reload fails they stay on screen.
      try {
        await queryClient.fetchQuery({
          queryKey: ['chat', sentTo],
          queryFn: () => fetchChatHistory(sentTo),
          staleTime: 0,
        })
        dispatch(removeSessionMessages(sentTo))
      } catch (error) {
        console.error('Could not reload the chat history:', error)
      }
    },
    onError: (error: any) => {
      console.error('Message send error:', error)
      // Phase 4: Messages stay in Redux (optimistic update preserved)
      // User sees the error but message is preserved
    },
    onSettled: () => {
      dispatch(setLoading(false))
    },
  })

  const handleSendMessage = (message: string) => {
    // Phase 4: Validate session before sending
    if (!currentSession || currentSession.status === 'CLOSED') {
      console.error('Cannot send message: session is not active')
      return
    }

    // Add user message immediately (optimistic update)
    const tempId = `msg-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
    const userMessage: Message = {
      id: tempId,
      sessionId: currentSession.id,
      role: 'user',
      content: message,
      timestamp: new Date().toISOString(),
    }
    dispatch(addMessage(userMessage))
    dispatch(setLoading(true))

    // Phase 4: Auto-save draft to localStorage (debounced by caller)
    try {
      // Note: Draft auto-save is handled in ChatPage with debounce
      localStorage.removeItem(`${DRAFT_KEY}_${sessionId}`)
    } catch (error) {
      console.error('Error clearing draft:', error)
    }

    // Send to API
    sendMessageMutation.mutate({ message, sessionId: currentSession.id })
  }

  // Phase 4: Recover draft from localStorage
  const getDraftForSession = (sid: string): string => {
    try {
      return localStorage.getItem(`${DRAFT_KEY}_${sid}`) || ''
    } catch (error) {
      console.error('Error reading draft:', error)
      return ''
    }
  }

  // Phase 4: Save draft to localStorage (called from ChatPage)
  const saveDraft = (text: string) => {
    if (!sessionId) return
    try {
      if (text.trim()) {
        localStorage.setItem(`${DRAFT_KEY}_${sessionId}`, text)
      } else {
        localStorage.removeItem(`${DRAFT_KEY}_${sessionId}`)
      }
    } catch (error) {
      console.error('Error saving draft:', error)
    }
  }

  return {
    messages: mergeSessionMessages(sessionId, chatHistory, messages),
    crisisLevel: sessionCrisis?.level ?? null,
    safety: sessionCrisis?.safety ?? null,
    isLoading: isLoadingHistory || sendMessageMutation.isPending,
    sendMessage: handleSendMessage,
    error: sendMessageMutation.error,
    getDraftForSession,
    saveDraft,
  }
}
