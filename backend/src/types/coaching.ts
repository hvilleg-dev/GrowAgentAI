/**
 * Persisted legacy stages. Keep these values stable because PostgreSQL stores
 * them as an enum and existing sessions already use them.
 */
export enum GROWStage {
  GOAL = 'GOAL',
  REALITY = 'REALITY',
  OPTIONS = 'OPTIONS',
  WILL = 'WILL',
  WRAP_UP = 'WRAP_UP',
  REFLECTION = 'REFLECTION',
  ACTION_PLAN = 'ACTION_PLAN'
}

/**
 * Simplified five-step experience presented to users.
 * This enum is application-level only; it does not require a DB migration.
 */
export enum CoachingPhase {
  FOCUS = 'FOCUS',
  EXPLORE = 'EXPLORE',
  OPTIONS = 'OPTIONS',
  ACTION = 'ACTION',
  REVIEW = 'REVIEW'
}

const LEGACY_STAGE_TO_PHASE: Record<GROWStage, CoachingPhase> = {
  [GROWStage.GOAL]: CoachingPhase.FOCUS,
  [GROWStage.REALITY]: CoachingPhase.EXPLORE,
  [GROWStage.OPTIONS]: CoachingPhase.OPTIONS,
  [GROWStage.WILL]: CoachingPhase.ACTION,
  [GROWStage.ACTION_PLAN]: CoachingPhase.ACTION,
  [GROWStage.WRAP_UP]: CoachingPhase.REVIEW,
  [GROWStage.REFLECTION]: CoachingPhase.REVIEW
};

const PHASE_TO_LEGACY_STAGE: Record<CoachingPhase, GROWStage> = {
  [CoachingPhase.FOCUS]: GROWStage.GOAL,
  [CoachingPhase.EXPLORE]: GROWStage.REALITY,
  [CoachingPhase.OPTIONS]: GROWStage.OPTIONS,
  [CoachingPhase.ACTION]: GROWStage.WILL,
  [CoachingPhase.REVIEW]: GROWStage.WRAP_UP
};

export function getCoachingPhase(stage?: string | null): CoachingPhase {
  if (!stage) return CoachingPhase.FOCUS;
  return LEGACY_STAGE_TO_PHASE[stage as GROWStage] || CoachingPhase.FOCUS;
}

export function getLegacyStageForPhase(phase: CoachingPhase): GROWStage {
  return PHASE_TO_LEGACY_STAGE[phase];
}

export function getCoachingPhaseStep(phase: CoachingPhase): number {
  return Object.values(CoachingPhase).indexOf(phase) + 1;
}

export interface CoachingSession {
  id: string;
  usuarioId: string;
  etapaActual: GROWStage;
  objetivo?: string;
  realidad?: string;
  opciones?: string[];
  voluntad?: string;
  resumen?: string;
  reflexion?: string;
  planAccion?: string;
  criadaEn: Date;
  actualizadaEn: Date;
  finalizadaEn?: Date;
}

export interface CoachingMessage {
  sesionId: string;
  role: 'user' | 'assistant';
  content: string;
  proveedor: string;
  modeloUsado: string;
  tokensInput: number;
  tokensOutput: number;
  costo: number;
  criadoEn: Date;
}

export type GrowStage = GROWStage;
