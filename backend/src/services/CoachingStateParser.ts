import { CoachingPhase } from '@/types/coaching';
import { MEMORY_FIELDS, SessionMemory } from '@/services/coaching/sessionMemory';

export interface ParsedCoachingState {
  content: string;
  phase?: CoachingPhase;
  /** Words of the person the model quotes to justify moving forward (checked by coaching/phaseGate.ts). */
  evidence?: string;
  /** Phrases the model proposes to remember (filtered by coaching/sessionMemory.ts). */
  memory?: SessionMemory;
  /** True when a <GROW_STATE> block was found in the model output. */
  markerPresent: boolean;
  /** True when the block carried a valid CoachingPhase value. */
  markerValid: boolean;
}

const STATE_BLOCK = /<GROW_STATE>\s*([\s\S]*?)\s*<\/GROW_STATE>/i;
const VALID_PHASES = new Set<string>(Object.values(CoachingPhase));

/**
 * Extracts the private state marker requested by the system prompt.
 * The marker is removed from user-visible text even when its JSON is invalid.
 * If a provider omits it, the caller can safely retain the previous phase.
 */
export function parseCoachingState(content: string): ParsedCoachingState {
  const match = content.match(STATE_BLOCK);
  if (!match) return { content: content.trim(), markerPresent: false, markerValid: false };

  let phase: CoachingPhase | undefined;
  let evidence: string | undefined;
  let memory: SessionMemory | undefined;
  try {
    const payload = JSON.parse(match[1]);
    if (payload && typeof payload.phase === 'string' && VALID_PHASES.has(payload.phase)) {
      phase = payload.phase as CoachingPhase;
    }
    if (typeof payload?.evidence === 'string') evidence = payload.evidence;
    if (payload?.memory && typeof payload.memory === 'object') {
      memory = {};
      for (const field of MEMORY_FIELDS) {
        if (typeof payload.memory[field] === 'string') memory[field] = payload.memory[field];
      }
    }
  } catch {
    // Keep the conversation usable if a provider returns malformed metadata.
  }

  return {
    content: content.replace(match[0], '').trim(),
    phase,
    evidence,
    memory,
    markerPresent: true,
    markerValid: phase !== undefined
  };
}
