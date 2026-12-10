// Auth Types
export interface User {
  id: string
  email: string
  name: string
  avatar?: string
  edad?: number
  genero?: string
  ocupacion?: string
  estiloCoaching?: string
  /** ISO 3166-1 alpha-2 code of the country used to pick help resources; absent when not shared. */
  pais?: string | null
  createdAt: string
}

export interface AuthResponse {
  token?: string
  tempToken?: string
  user: User
  requires2FA?: boolean
  message?: string
}

// Session Types
export type SessionStatus = 'ACTIVE' | 'PAUSED' | 'CLOSED'

export interface Session {
  id: string
  usuarioId: string
  goalId?: string
  objetivo?: string
  etapaActual: string
  realidad?: string
  opciones?: string[]
  voluntad?: string
  resumen?: string
  reflexion?: string
  planAccion?: string
  criadaEn: string
  actualizadaEn: string
  finalizadaEn?: string
  status: SessionStatus
  expiresAt: string
  pausedAt?: string
  pausedDuration: number
  warningShownAt?: string
  deviceId?: string
}

export interface CreateSessionRequest {
  usuarioId: string
  goalId?: string
  objetivo?: string
  tema?: string
  deviceId?: string
}

// Message Types
export interface Message {
  id: string
  sessionId: string
  role: 'user' | 'assistant'
  content: string
  crisisDetected?: boolean
  crisisLevel?: 'critico' | 'alto' | 'medio' | 'bajo' | 'ninguno'
  timestamp: string
}

export interface ChatRequest {
  sessionId: string
  userId: string
  message: string
}

/** Help resources as the server resolves them (already in the user's language). */
export interface SafetyHelpLine {
  name: string
  phone: string
  tel: string
  instructions: string
  hours: string
  channels: string[]
  sms?: { number: string; body: string }
  chatUrl?: string
}

export interface SafetyEmergencyNumber {
  name: string
  phone: string
  tel: string
}

export interface SafetyResources {
  country: string | null
  crisisLines: SafetyHelpLine[]
  emergency: SafetyEmergencyNumber[]
  directoryUrl: string
  emergencyHint: string
}

/** Present on the chat response when the reply is a predefined safety message. */
export interface SafetyInfo {
  level: 'RISK' | 'IMMINENT'
  category: 'self_harm' | 'external'
  hold: boolean
  resources: SafetyResources
}

export interface ChatResponse {
  id: string
  role: 'assistant'
  content: string
  crisisLevel?: string
  safety?: SafetyInfo
  etapaActual?: string
  coachingPhase?: 'FOCUS' | 'EXPLORE' | 'OPTIONS' | 'ACTION' | 'REVIEW'
  coachingStep?: number
  timestamp: string
}

// GROW Framework Types
export interface Goal {
  id: string
  description: string
  // GROW fields returned by GET /api/goals (see the backend Goal entity)
  goal?: string
  reality?: string
  options?: string[]
  will?: string
  followUp?: string // not stored by the backend yet; GoalsPage shows it when present
  status: 'not_started' | 'in_progress' | 'completed'
  dueDate?: string
  metrics?: string[]
}

export interface GoalSession {
  sessionId: string
  goal: Goal
  reality: string
  options: string[]
  will: string
  followUp: string
}

// API Response Types
export interface ApiError {
  code: string
  message: string
  details?: Record<string, any>
}

export interface PaginatedResponse<T> {
  data: T[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
}

// UI Types
export type CrisisLevel = 'critico' | 'alto' | 'medio' | 'bajo' | 'ninguno'
export type Theme = 'light' | 'dark'
export type Language = 'en' | 'es'

export interface UIState {
  sidebarOpen: boolean
  theme: Theme
  language: Language
  notifications: Notification[]
}

export interface Notification {
  id: string
  type: 'info' | 'success' | 'warning' | 'error'
  message: string
  duration?: number
}
