import { CoachingPhase } from '@/types/coaching';

/**
 * The model proposes the step of the method and the server decides. Going back or staying is always allowed. Going
 * forward needs a quote that really is in one of the person's messages, and never happens in a turn of distress.
 * The quote proves the words were said, not that they justify the step: that is what the evaluation measures.
 */
const ORDER: CoachingPhase[] = [
  CoachingPhase.FOCUS,
  CoachingPhase.EXPLORE,
  CoachingPhase.OPTIONS,
  CoachingPhase.ACTION,
  CoachingPhase.REVIEW
];

export type PhaseGateReason = 'stay' | 'back' | 'forward' | 'distress' | 'no_evidence' | 'evidence_not_found';

export interface PhaseGateInput {
  current: CoachingPhase;
  proposed?: CoachingPhase;
  evidence?: string;
  /** What the person wrote in this session, including the current message. */
  personMessages: string[];
  distress: boolean;
}

/** Lower case, without accents or punctuation, so that a faithful quote is not rejected for how it was copied. */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The message of the person that contains the quote, or undefined. Whole words only, and inside one message: pieces of
 * two messages do not make a sentence the person said. A single letter would be "found" in almost anything.
 */
export function quoteSource(personMessages: string[], quote: string | undefined): string | undefined {
  const needle = normalize(quote ?? '');
  if (needle.length < 2) return undefined;
  return personMessages.find(message => ` ${normalize(message)} `.includes(` ${needle} `));
}

export function gatePhase(input: PhaseGateInput): { phase: CoachingPhase; reason: PhaseGateReason } {
  const { current, proposed, evidence, personMessages, distress } = input;
  if (!proposed || proposed === current) return { phase: current, reason: 'stay' };
  if (ORDER.indexOf(proposed) < ORDER.indexOf(current)) return { phase: proposed, reason: 'back' };
  if (distress) return { phase: current, reason: 'distress' };

  if (normalize(evidence ?? '').length < 2) return { phase: current, reason: 'no_evidence' };
  const found = quoteSource(personMessages, evidence) !== undefined;
  return found ? { phase: proposed, reason: 'forward' } : { phase: current, reason: 'evidence_not_found' };
}
