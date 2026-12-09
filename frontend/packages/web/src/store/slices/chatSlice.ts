import { createSlice } from '@reduxjs/toolkit'
import type { PayloadAction } from '@reduxjs/toolkit'
import type { Message, CrisisLevel, SafetyInfo } from '@/types'
import { mergeCrisis } from '@/utils/safetyState'

/** What the chat knows about the emotional-safety state of ONE session. */
export interface SessionCrisis {
  level: CrisisLevel
  /** Present when the last safety reply came with its help resources (RISK / IMMINENT). */
  safety?: SafetyInfo
}

interface ChatState {
  messages: Message[]
  inputText: string
  loading: boolean
  /** Per session: a session's state must never show up in another session. */
  crisisBySession: Record<string, SessionCrisis>
}

const initialState: ChatState = {
  messages: [],
  inputText: '',
  loading: false,
  crisisBySession: {},
}

const chatSlice = createSlice({
  name: 'chat',
  initialState,
  reducers: {
    setInputText: (state, action) => {
      state.inputText = action.payload
    },
    addMessage: (state, action) => {
      state.messages.push(action.payload)
    },
    setMessages: (state, action) => {
      state.messages = action.payload
    },
    // Drop the locally added messages of one session (once the server history has them).
    removeSessionMessages: (state, action) => {
      state.messages = state.messages.filter((message) => message.sessionId !== action.payload)
    },
    setLoading: (state, action) => {
      state.loading = action.payload
    },
    setSessionCrisis: (state, action: PayloadAction<{ sessionId: string; crisis: SessionCrisis }>) => {
      const { sessionId, crisis } = action.payload
      state.crisisBySession[sessionId] = mergeCrisis(state.crisisBySession[sessionId], crisis)
    },
    clearChat: (state) => {
      state.messages = []
      state.inputText = ''
      state.crisisBySession = {}
    },
    resetChat: (state) => {
      // Reset to initial state (called during logout)
      state.messages = []
      state.inputText = ''
      state.loading = false
      state.crisisBySession = {}
    },
  },
})

export const { setInputText, addMessage, setMessages, removeSessionMessages, setLoading, setSessionCrisis, clearChat, resetChat } = chatSlice.actions
export default chatSlice.reducer
