import * as Sentry from '@sentry/node';
import type { CrisisAssessment, CrisisLevel } from './types';

/** `crisisLevel` values the existing clients already understand (Spanish, lower case). */
export type LegacyCrisisLevel = 'medio' | 'alto' | 'critico';

/** DISTRESS -> medio, RISK -> alto, IMMINENT -> critico. NONE has no value (the field is omitted). */
export function toLegacyCrisisLevel(level: CrisisLevel): LegacyCrisisLevel | undefined {
  if (level === 'DISTRESS') return 'medio';
  if (level === 'RISK') return 'alto';
  if (level === 'IMMINENT') return 'critico';
  return undefined;
}

/** Value stored in `alertas_crisis.nivelRiesgo` (the existing enum is kept as is). */
export function toAlertRiskLevel(level: CrisisLevel): 'alto' | 'critico' {
  return level === 'IMMINENT' ? 'critico' : 'alto';
}

/**
 * Sends a crisis event to Sentry. It carries only the level, the detecting layer, the category and the
 * alert row id: never the message, the conversation, the user's identity or the request body.
 */
export function reportCrisisToSentry(assessment: CrisisAssessment, alertId: string | null): void {
  Sentry.withScope(scope => {
    // The request handler attaches the incoming request (headers, body, user) to events through this
    // metadata. A crisis event must not carry it.
    scope.setSDKProcessingMetadata({ request: undefined });
    scope.setUser(null);
    scope.setLevel('warning');
    scope.setTags({
      crisis_level: assessment.level,
      detection_layer: assessment.layer ?? 'none',
      crisis_category: assessment.category ?? 'none',
      classifier_status: assessment.classifier,
      alert_persisted: alertId ? 'true' : 'false'
    });
    if (alertId) {
      scope.setExtra('alertId', alertId);
    }
    Sentry.captureMessage('crisis_detected');
  });
}
