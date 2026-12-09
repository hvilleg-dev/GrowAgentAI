import Joi from 'joi';
import { COMMITMENT_STATUSES } from '@/database/entities/Commitment';
import { COMMITMENT_EVENT_TYPES } from '@/database/entities/CommitmentEvent';
import { MILESTONE_STATUSES } from '@/database/entities/GoalMilestone';
import { CHECK_IN_DIMENSIONS, CHECK_IN_SOURCES } from '@/database/entities/CheckIn';
import { INSIGHT_STATUSES } from '@/database/entities/SessionInsight';

/**
 * Request schemas of the Progress Engine routes (F3.1). Unlike the older routes, unknown keys are rejected
 * (Joi's default), so a typo or an attempt to set a field the API does not own fails loudly with 400.
 * `usuarioId` is accepted on create only to stay consistent with the other routes: it must equal the token's user.
 */

/** Clock skew tolerated when a client reports when something happened. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

const uuid = Joi.string().uuid();
const text = (max: number) => Joi.string().trim().min(1).max(max);
/** Optional free text; null or an empty string clears it. */
const optionalText = (max: number) => Joi.string().trim().max(max).allow(null, '');
const instant = Joi.date().iso();
const pastInstant = Joi.date()
  .iso()
  .custom((value: Date, helpers) =>
    value.getTime() > Date.now() + FUTURE_TOLERANCE_MS ? helpers.message({ custom: '{{#label}} no puede estar en el futuro' } as any) : value
  );

/** Page size of every list: 1-100, 50 by default. */
const page = {
  limit: Joi.number().integer().min(1).max(100).default(50),
  offset: Joi.number().integer().min(0).max(100000).default(0)
};

export interface Page {
  limit: number;
  offset: number;
}

export const progressSchemas = {
  // ---- commitments
  createCommitment: Joi.object({
    usuarioId: uuid,
    goalId: uuid.allow(null),
    sesionId: uuid.allow(null),
    action: text(500).required(),
    dueAt: instant.allow(null),
    successCriteria: optionalText(1000),
    obstacle: optionalText(1000),
    ifThenPlan: optionalText(1000),
    confidence: Joi.number().integer().min(1).max(10).allow(null),
    // A commitment created through the API is the user's own decision; `proposed` is for candidates.
    status: Joi.string().valid('proposed', 'accepted').default('accepted')
  }),

  updateCommitment: Joi.object({
    action: text(500),
    dueAt: instant.allow(null),
    successCriteria: optionalText(1000),
    obstacle: optionalText(1000),
    ifThenPlan: optionalText(1000),
    confidence: Joi.number().integer().min(1).max(10).allow(null),
    status: Joi.string().valid(...COMMITMENT_STATUSES),
    note: optionalText(1000),
    // The API only records what the user reports; recorded/verified evidence is for trusted server workflows.
    evidenceType: Joi.string().valid('self_report'),
    occurredAt: pastInstant
  })
    .min(1)
    .with('note', 'status')
    .with('evidenceType', 'status')
    .with('occurredAt', 'status'),

  listCommitments: Joi.object({
    status: Joi.string().valid(...COMMITMENT_STATUSES),
    goalId: uuid,
    sesionId: uuid,
    dueBefore: instant,
    dueAfter: instant,
    ...page
  }),

  addCommitmentEvent: Joi.object({
    type: Joi.string()
      .valid(...COMMITMENT_EVENT_TYPES)
      .required(),
    note: optionalText(1000).when('type', { is: 'note', then: text(1000).required() }),
    evidenceType: Joi.string().valid('self_report').default('self_report'),
    occurredAt: pastInstant,
    // The new date when the event is `rescheduled`.
    dueAt: instant
  }),

  listEvents: Joi.object({ ...page }),

  // ---- milestones
  createMilestone: Joi.object({
    goalId: uuid.required(),
    title: text(200).required(),
    description: optionalText(1000),
    weight: Joi.number().integer().min(1).max(1000).default(1),
    dueAt: instant.allow(null),
    order: Joi.number().integer().min(0).max(10000)
  }),

  updateMilestone: Joi.object({
    title: text(200),
    description: optionalText(1000),
    weight: Joi.number().integer().min(1).max(1000),
    dueAt: instant.allow(null),
    order: Joi.number().integer().min(0).max(10000),
    status: Joi.string().valid(...MILESTONE_STATUSES)
  }).min(1),

  listMilestones: Joi.object({
    goalId: uuid,
    status: Joi.string().valid(...MILESTONE_STATUSES),
    ...page
  }),

  // ---- check-ins
  createCheckIn: Joi.object({
    usuarioId: uuid,
    goalId: uuid.required(),
    dimension: Joi.string()
      .valid(...CHECK_IN_DIMENSIONS)
      .required(),
    score: Joi.number().integer().required(),
    scaleMin: Joi.number().integer().min(0).max(100).default(1),
    scaleMax: Joi.number().integer().min(1).max(100).default(10),
    // What the user was shown: needed to interpret the score later.
    question: text(500).required(),
    source: Joi.string()
      .valid(...CHECK_IN_SOURCES)
      .default('periodic'),
    recordedAt: pastInstant
  }),

  listCheckIns: Joi.object({
    goalId: uuid,
    dimension: Joi.string().valid(...CHECK_IN_DIMENSIONS),
    source: Joi.string().valid(...CHECK_IN_SOURCES),
    from: instant,
    to: instant,
    ...page
  }),

  // ---- insights
  createInsight: Joi.object({
    sesionId: uuid.required(),
    goalId: uuid.allow(null),
    text: text(1000).required()
  }),

  updateInsight: Joi.object({
    status: Joi.string().valid('confirmed', 'rejected'),
    text: text(1000)
  }).min(1),

  listInsights: Joi.object({
    status: Joi.string().valid(...INSIGHT_STATUSES),
    sesionId: uuid,
    goalId: uuid,
    ...page
  }),

  // ---- snapshots (read-only)
  listSnapshots: Joi.object({
    goalId: uuid,
    from: instant,
    to: instant,
    ...page
  }),

  // ---- analytics
  createAnalyticsEvent: Joi.object({
    usuarioId: uuid,
    // snake_case / dotted identifier, e.g. "goal_created" or "commitment.done"
    name: Joi.string()
      .pattern(/^[a-z][a-z0-9_.]{1,63}$/)
      .required(),
    props: Joi.object()
      .default({})
      .custom((value: object, helpers) =>
        JSON.stringify(value).length > MAX_ANALYTICS_PROPS_BYTES
          ? helpers.message({ custom: '{{#label}} es demasiado grande' } as any)
          : value
      )
  })
};

export const MAX_ANALYTICS_PROPS_BYTES = 2048;
