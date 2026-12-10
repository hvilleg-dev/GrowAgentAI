import { Router, Request, Response, NextFunction } from 'express';
import { validateData } from '@/utils/validators';
import { progressSchemas } from '@/utils/progressValidators';
import {
  resolveUserId,
  findOwnedCommitment,
  findOwnedMilestone,
  findOwnedCheckIn,
  findOwnedInsight,
  findOwnedSnapshot
} from '@/utils/ownership';
import {
  createCommitment,
  listCommitments,
  updateCommitment,
  addCommitmentEvent,
  listCommitmentEvents
} from '@/services/progress/CommitmentService';
import { createMilestone, listMilestones, updateMilestone, deleteMilestone } from '@/services/progress/MilestoneService';
import { createCheckIn, listCheckIns } from '@/services/progress/CheckInService';
import { createInsight, listInsights, updateInsight } from '@/services/progress/InsightService';
import { listSnapshots } from '@/services/progress/SnapshotService';
import { recordAnalyticsEvent } from '@/services/progress/AnalyticsService';

/**
 * Progress Engine routes (F3.1). They are mounted behind `authMiddleware` (see createApp); every handler takes the
 * caller from the token (`resolveUserId`) and looks resources up together with their owner, so someone else's
 * resource answers 404 exactly like one that does not exist. Bodies and queries are validated with Joi.
 *
 * Commitment events are append-only: there is deliberately no route that edits or deletes one.
 */

const handle =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };

const body = <T>(req: Request, schema: keyof typeof progressSchemas): Promise<T> =>
  validateData<T>(req.body ?? {}, progressSchemas[schema]);
const query = <T>(req: Request, schema: keyof typeof progressSchemas): Promise<T> =>
  validateData<T>(req.query, progressSchemas[schema]);

/** A `usuarioId` in the body is only accepted if it is the token's user (403 otherwise); it is never used as identity. */
function callerOf(req: Request, claimed: unknown): string {
  return resolveUserId(req, claimed);
}

export function createCommitmentRoutes(): Router {
  const router = Router();

  router.post(
    '/',
    handle(async (req, res) => {
      const { usuarioId, ...input } = await body<any>(req, 'createCommitment');
      res.status(201).json(await createCommitment(callerOf(req, usuarioId), { ...input, evidenceType: 'self_report' }));
    })
  );

  router.get(
    '/',
    handle(async (req, res) => {
      res.json(await listCommitments(resolveUserId(req), await query<any>(req, 'listCommitments')));
    })
  );

  router.get(
    '/:commitmentId',
    handle(async (req, res) => {
      res.json(await findOwnedCommitment(req.params.commitmentId, resolveUserId(req)));
    })
  );

  router.patch(
    '/:commitmentId',
    handle(async (req, res) => {
      const patch = await body<any>(req, 'updateCommitment');
      res.json(await updateCommitment(req.params.commitmentId, resolveUserId(req), patch));
    })
  );

  router.get(
    '/:commitmentId/events',
    handle(async (req, res) => {
      res.json(await listCommitmentEvents(req.params.commitmentId, resolveUserId(req), await query<any>(req, 'listEvents')));
    })
  );

  router.post(
    '/:commitmentId/events',
    handle(async (req, res) => {
      const input = await body<any>(req, 'addCommitmentEvent');
      res.status(201).json(await addCommitmentEvent(req.params.commitmentId, resolveUserId(req), input));
    })
  );

  return router;
}

export function createMilestoneRoutes(): Router {
  const router = Router();

  router.post(
    '/',
    handle(async (req, res) => {
      res.status(201).json(await createMilestone(resolveUserId(req), await body<any>(req, 'createMilestone')));
    })
  );

  router.get(
    '/',
    handle(async (req, res) => {
      res.json(await listMilestones(resolveUserId(req), await query<any>(req, 'listMilestones')));
    })
  );

  router.get(
    '/:milestoneId',
    handle(async (req, res) => {
      res.json(await findOwnedMilestone(req.params.milestoneId, resolveUserId(req)));
    })
  );

  router.patch(
    '/:milestoneId',
    handle(async (req, res) => {
      res.json(await updateMilestone(req.params.milestoneId, resolveUserId(req), await body<any>(req, 'updateMilestone')));
    })
  );

  router.delete(
    '/:milestoneId',
    handle(async (req, res) => {
      await deleteMilestone(req.params.milestoneId, resolveUserId(req));
      res.json({ message: 'Hito eliminado' });
    })
  );

  return router;
}

export function createCheckInRoutes(): Router {
  const router = Router();

  router.post(
    '/',
    handle(async (req, res) => {
      const { usuarioId, ...input } = await body<any>(req, 'createCheckIn');
      res.status(201).json(await createCheckIn(callerOf(req, usuarioId), input));
    })
  );

  router.get(
    '/',
    handle(async (req, res) => {
      res.json(await listCheckIns(resolveUserId(req), await query<any>(req, 'listCheckIns')));
    })
  );

  router.get(
    '/:checkInId',
    handle(async (req, res) => {
      res.json(await findOwnedCheckIn(req.params.checkInId, resolveUserId(req)));
    })
  );

  return router;
}

export function createInsightRoutes(): Router {
  const router = Router();

  router.post(
    '/',
    handle(async (req, res) => {
      res.status(201).json(await createInsight(resolveUserId(req), await body<any>(req, 'createInsight')));
    })
  );

  router.get(
    '/',
    handle(async (req, res) => {
      res.json(await listInsights(resolveUserId(req), await query<any>(req, 'listInsights')));
    })
  );

  router.get(
    '/:insightId',
    handle(async (req, res) => {
      res.json(await findOwnedInsight(req.params.insightId, resolveUserId(req)));
    })
  );

  router.patch(
    '/:insightId',
    handle(async (req, res) => {
      res.json(await updateInsight(req.params.insightId, resolveUserId(req), await body<any>(req, 'updateInsight')));
    })
  );

  return router;
}

/** Read-only: snapshots are produced by the progress calculation, never by clients. */
export function createSnapshotRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    handle(async (req, res) => {
      res.json(await listSnapshots(resolveUserId(req), await query<any>(req, 'listSnapshots')));
    })
  );

  router.get(
    '/:snapshotId',
    handle(async (req, res) => {
      res.json(await findOwnedSnapshot(req.params.snapshotId, resolveUserId(req)));
    })
  );

  return router;
}

export function createAnalyticsRoutes(): Router {
  const router = Router();

  router.post(
    '/events',
    handle(async (req, res) => {
      const { usuarioId, ...input } = await body<any>(req, 'createAnalyticsEvent');
      const event = await recordAnalyticsEvent(callerOf(req, usuarioId), input);
      res.status(201).json({ id: event.id, name: event.name, at: event.at });
    })
  );

  return router;
}
