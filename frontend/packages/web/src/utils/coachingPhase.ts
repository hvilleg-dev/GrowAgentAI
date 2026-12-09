export type CoachingPhase = 'FOCUS' | 'EXPLORE' | 'OPTIONS' | 'ACTION' | 'REVIEW'

const LEGACY_STAGE_PHASE: Record<string, CoachingPhase> = {
  GOAL: 'FOCUS',
  REALITY: 'EXPLORE',
  OPTIONS: 'OPTIONS',
  WILL: 'ACTION',
  ACTION_PLAN: 'ACTION',
  WRAP_UP: 'REVIEW',
  REFLECTION: 'REVIEW',
}

const PHASE_ORDER: CoachingPhase[] = ['FOCUS', 'EXPLORE', 'OPTIONS', 'ACTION', 'REVIEW']

export function getCoachingPhase(stage?: string | null): CoachingPhase {
  return stage ? LEGACY_STAGE_PHASE[stage] || 'FOCUS' : 'FOCUS'
}

export function getCoachingPhaseStep(stage?: string | null): number {
  return PHASE_ORDER.indexOf(getCoachingPhase(stage)) + 1
}
