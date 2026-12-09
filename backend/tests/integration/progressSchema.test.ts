import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { CommitmentEvent, ProgressSnapshot } from '@/database/entities';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

/**
 * Progress Engine schema (F3.1): the append-only guard on commitment_events, what deleting goals,
 * sessions and users does to the new tables, and the invariants the database itself enforces.
 * Everything here talks to the real database; nothing is mocked.
 */
describe('Progress Engine schema', () => {
  let app: Express;
  let user: RegisteredUser;

  beforeAll(async () => {
    ({ app } = await buildTestApp());
  });
  afterAll(async () => {
    await closeTestApp();
  });
  beforeEach(async () => {
    await resetDatabase();
    user = await registerUser(app);
  });

  /** INSERT ... RETURNING * for tests that need rows the API does not (yet) create. jsonb values are passed as JSON text. */
  async function insert(table: string, row: Record<string, unknown>): Promise<Record<string, any>> {
    const columns = Object.keys(row);
    const values = columns.map(column => (row[column] !== null && typeof row[column] === 'object' && !(row[column] instanceof Date) ? JSON.stringify(row[column]) : row[column]));
    const sql = `INSERT INTO "${table}" (${columns.map(c => `"${c}"`).join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`;
    return (await AppDataSource.query(sql, values))[0];
  }
  const count = async (table: string, where = 'TRUE', params: unknown[] = []): Promise<number> =>
    (await AppDataSource.query(`SELECT COUNT(*)::int AS n FROM "${table}" WHERE ${where}`, params))[0].n;

  const newGoal = async (usuarioId = user.id) =>
    (await insert('goals', { id: randomUUID(), usuarioId, description: 'd', goal: 'g', reality: '', options: '', will: '' })).id as string;
  const newSession = async (usuarioId = user.id, goalId: string | null = null) =>
    (await insert('sesiones', { id: randomUUID(), usuarioId, goalId })).id as string;
  const newCommitment = async (overrides: Record<string, unknown> = {}) =>
    (await insert('commitments', { id: randomUUID(), usuarioId: user.id, action: 'Llamar a mi jefe', ...overrides })).id as string;
  const newEvent = async (commitmentId: string, overrides: Record<string, unknown> = {}) =>
    (await insert('commitment_events', { id: randomUUID(), commitmentId, type: 'note', note: 'original', ...overrides })).id as string;

  describe('commitment_events is append-only', () => {
    let commitmentId: string;
    let eventId: string;
    beforeEach(async () => {
      commitmentId = await newCommitment();
      eventId = await newEvent(commitmentId);
    });

    const eventRows = () => AppDataSource.query('SELECT * FROM commitment_events ORDER BY id');

    it('accepts new events', async () => {
      await newEvent(commitmentId, { type: 'done', note: null, evidenceType: 'recorded' });
      expect(await count('commitment_events')).toBe(2);
    });

    it.each([
      ['the note', `UPDATE commitment_events SET note = 'reescrito'`],
      ['the type', `UPDATE commitment_events SET type = 'done'`],
      ['the evidence type', `UPDATE commitment_events SET "evidenceType" = 'verified'`],
      ['the date', `UPDATE commitment_events SET "occurredAt" = now() - interval '1 year'`],
      ['the commitment it belongs to', `UPDATE commitment_events SET "commitmentId" = (SELECT id FROM commitments LIMIT 1)`],
      ['the id', `UPDATE commitment_events SET id = gen_random_uuid()`],
      ['nothing at all (a no-op value)', `UPDATE commitment_events SET note = note`]
    ])('rejects an UPDATE of %s', async (_what, sql) => {
      const before = await eventRows();
      await expect(AppDataSource.query(sql)).rejects.toThrow(/append-only/);
      expect(await eventRows()).toEqual(before);
    });

    it('rejects deleting one event, or all of them', async () => {
      await newEvent(commitmentId, { note: 'second' });
      const before = await eventRows();
      await expect(AppDataSource.query('DELETE FROM commitment_events WHERE id = $1', [eventId])).rejects.toThrow(/append-only/);
      await expect(AppDataSource.query('DELETE FROM commitment_events')).rejects.toThrow(/append-only/);
      expect(await eventRows()).toEqual(before);
    });

    it('rejects changes made through the ORM as well', async () => {
      const repo = AppDataSource.getRepository(CommitmentEvent);
      const event = await repo.findOneByOrFail({ id: eventId });
      await expect(repo.save({ ...event, note: 'cambiado' })).rejects.toThrow(/append-only/);
      await expect(repo.update({ id: eventId }, { note: 'cambiado' })).rejects.toThrow(/append-only/);
      await expect(repo.delete({ id: eventId })).rejects.toThrow(/append-only/);
      await expect(repo.remove(event)).rejects.toThrow(/append-only/);
      expect((await repo.findOneByOrFail({ id: eventId })).note).toBe('original');
    });

    it('rolls back the whole transaction when an event is touched', async () => {
      const runner = AppDataSource.createQueryRunner();
      await runner.startTransaction();
      await runner.query(`UPDATE commitments SET action = 'cambiada' WHERE id = $1`, [commitmentId]);
      await expect(runner.query('DELETE FROM commitment_events')).rejects.toThrow(/append-only/);
      await runner.rollbackTransaction();
      await runner.release();
      expect((await AppDataSource.query('SELECT action FROM commitments WHERE id = $1', [commitmentId]))[0].action).toBe('Llamar a mi jefe');
    });

    it('rejects a delete issued from inside another trigger while the commitment still exists', async () => {
      // pg_trigger_depth() > 1 alone is not enough: the guard also requires that the commitment is gone.
      await AppDataSource.query(`
        CREATE FUNCTION zz_sneaky_delete() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN DELETE FROM commitment_events; RETURN NEW; END $$`);
      await AppDataSource.query(`CREATE TRIGGER zz_sneaky BEFORE INSERT ON analytics_events FOR EACH ROW EXECUTE FUNCTION zz_sneaky_delete()`);
      try {
        await expect(insert('analytics_events', { id: randomUUID(), usuarioId: user.id, name: 'x' })).rejects.toThrow(/append-only/);
        expect(await count('commitment_events')).toBe(1);
      } finally {
        await AppDataSource.query('DROP TRIGGER zz_sneaky ON analytics_events');
        await AppDataSource.query('DROP FUNCTION zz_sneaky_delete()');
      }
    });

    it('rejects a direct delete even when the commitment is already gone (only the foreign key cascade may delete)', async () => {
      // With the foreign key out of the way the event is orphaned: "the commitment no longer exists" alone must
      // not be enough, the delete also has to come from inside the cascade. Everything is rolled back.
      const runner = AppDataSource.createQueryRunner();
      await runner.startTransaction();
      try {
        await runner.query('ALTER TABLE commitment_events DROP CONSTRAINT "FK_commitment_events_commitment"');
        await runner.query('DELETE FROM commitments WHERE id = $1', [commitmentId]);
        await expect(runner.query('DELETE FROM commitment_events WHERE id = $1', [eventId])).rejects.toThrow(/append-only/);
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }
      expect(await count('commitment_events')).toBe(1);
      expect(await count('commitments', 'id = $1', [commitmentId])).toBe(1);
    });

    it('lets events go only with their commitment (cascade), and only those', async () => {
      const other = await newCommitment({ action: 'otra' });
      await newEvent(other, { note: 'de la otra' });

      await AppDataSource.query('DELETE FROM commitments WHERE id = $1', [commitmentId]);

      expect(await count('commitment_events', '"commitmentId" = $1', [commitmentId])).toBe(0);
      expect(await count('commitment_events', '"commitmentId" = $1', [other])).toBe(1);
    });
  });

  describe('what the routes that already delete things do to the Progress Engine tables', () => {
    const progressRowsOfGoal = async (goalId: string) => ({
      milestones: await count('goal_milestones', '"goalId" = $1', [goalId]),
      checkIns: await count('check_ins', '"goalId" = $1', [goalId]),
      snapshots: await count('progress_snapshots', '"goalId" = $1', [goalId]),
      commitments: await count('commitments', '"goalId" = $1', [goalId])
    });

    async function fillGoal(goalId: string) {
      await insert('goal_milestones', { id: randomUUID(), goalId, title: 'Hito' });
      await insert('check_ins', { id: randomUUID(), usuarioId: user.id, goalId, dimension: 'confidence', score: 7 });
      await insert('progress_snapshots', { id: randomUUID(), goalId, completionPct: 50, doneMilestones: 1, totalMilestones: 2 });
      const commitmentId = await newCommitment({ goalId, status: 'accepted' });
      await newEvent(commitmentId);
      await newEvent(commitmentId, { type: 'done', note: null });
    }

    it('DELETE /api/goals/:id removes the goal with its milestones, check-ins, snapshots, commitments and events', async () => {
      const created = await request(app)
        .post('/api/goals')
        .set(bearer(user.token))
        .send({ description: 'Mi meta', goal: 'Mi meta' });
      const goalId: string = created.body.id;
      const otherGoal = await newGoal();
      await fillGoal(goalId);
      await fillGoal(otherGoal);
      expect(await progressRowsOfGoal(goalId)).toEqual({ milestones: 1, checkIns: 1, snapshots: 1, commitments: 1 });
      expect(await count('commitment_events')).toBe(4);

      const res = await request(app).delete(`/api/goals/${goalId}`).set(bearer(user.token));

      expect(res.status).toBe(200);
      expect(await progressRowsOfGoal(goalId)).toEqual({ milestones: 0, checkIns: 0, snapshots: 0, commitments: 0 });
      expect(await count('commitment_events')).toBe(2); // only the other goal's events remain
      expect(await progressRowsOfGoal(otherGoal)).toEqual({ milestones: 1, checkIns: 1, snapshots: 1, commitments: 1 });
    });

    it('DELETE /api/sessions/:id removes the session and its insights but keeps the commitments it produced', async () => {
      const goalId = await newGoal();
      const created = await request(app).post('/api/sessions').set(bearer(user.token)).send({ goalId });
      const sesionId: string = created.body.id;
      await request(app).post(`/api/sessions/${sesionId}/close`).set(bearer(user.token));
      await insert('session_insights', { id: randomUUID(), sesionId, goalId, text: 'Aprendí algo', status: 'confirmed' });
      const commitmentId = await newCommitment({ goalId, sesionId, status: 'accepted' });
      await newEvent(commitmentId);

      const res = await request(app).delete(`/api/sessions/${sesionId}`).set(bearer(user.token));

      expect(res.status).toBe(200);
      expect(await count('session_insights')).toBe(0);
      const [commitment] = await AppDataSource.query('SELECT "sesionId", "goalId", status FROM commitments WHERE id = $1', [commitmentId]);
      expect(commitment).toEqual({ sesionId: null, goalId, status: 'accepted' });
      expect(await count('commitment_events')).toBe(1);
    });

    it('deleting only the goal of an insight keeps the insight', async () => {
      const goalId = await newGoal();
      const sesionId = await newSession(user.id, goalId);
      await insert('session_insights', { id: randomUUID(), sesionId, goalId, text: 'Aprendizaje' });

      expect((await request(app).delete(`/api/goals/${goalId}`).set(bearer(user.token))).status).toBe(200);

      const [insight] = await AppDataSource.query('SELECT "goalId", "sesionId" FROM session_insights');
      expect(insight).toEqual({ goalId: null, sesionId });
    });

    it('deleting a user removes their commitments, events and analytics events', async () => {
      const commitmentId = await newCommitment();
      await newEvent(commitmentId);
      await insert('analytics_events', { id: randomUUID(), usuarioId: user.id, name: 'goal_created' });
      const bystander = await registerUser(app);
      const bystanderCommitment = await newCommitment({ usuarioId: bystander.id });
      await newEvent(bystanderCommitment);

      await AppDataSource.query('DELETE FROM usuarios WHERE id = $1', [user.id]);

      expect(await count('commitments', '"usuarioId" = $1', [user.id])).toBe(0);
      expect(await count('analytics_events')).toBe(0);
      expect(await count('commitment_events')).toBe(1);
      expect(await count('commitments')).toBe(1);
    });
  });

  describe('invariants enforced by the database', () => {
    const goalAndUser = async () => ({ usuarioId: user.id, goalId: await newGoal() });

    it.each([
      ['a commitment with an unknown status', 'CHK_commitments_status', () => insert('commitments', { id: randomUUID(), usuarioId: user.id, action: 'a', status: 'hecho' })],
      ['a commitment with confidence 0', 'CHK_commitments_confidence', () => insert('commitments', { id: randomUUID(), usuarioId: user.id, action: 'a', confidence: 0 })],
      ['a commitment with confidence 11', 'CHK_commitments_confidence', () => insert('commitments', { id: randomUUID(), usuarioId: user.id, action: 'a', confidence: 11 })],
      ['an event with an unknown type', 'CHK_commitment_events_type', async () => insert('commitment_events', { id: randomUUID(), commitmentId: await newCommitment(), type: 'borrado' })],
      ['an event with an unknown evidence type', 'CHK_commitment_events_evidence', async () => insert('commitment_events', { id: randomUUID(), commitmentId: await newCommitment(), type: 'note', evidenceType: 'rumor' })],
      ['a milestone with weight 0', 'CHK_goal_milestones_weight', async () => insert('goal_milestones', { id: randomUUID(), goalId: await newGoal(), title: 't', weight: 0 })],
      ['a milestone with weight 1001', 'CHK_goal_milestones_weight', async () => insert('goal_milestones', { id: randomUUID(), goalId: await newGoal(), title: 't', weight: 1001 })],
      ['a milestone with an unknown status', 'CHK_goal_milestones_status', async () => insert('goal_milestones', { id: randomUUID(), goalId: await newGoal(), title: 't', status: 'listo' })],
      ['a completed milestone without a completion date', 'CHK_goal_milestones_completed', async () => insert('goal_milestones', { id: randomUUID(), goalId: await newGoal(), title: 't', status: 'completed' })],
      ['a milestone with a completion date that is not completed', 'CHK_goal_milestones_completed', async () => insert('goal_milestones', { id: randomUUID(), goalId: await newGoal(), title: 't', completedAt: new Date() })],
      ['a check-in with an unknown dimension', 'CHK_check_ins_dimension', async () => insert('check_ins', { id: randomUUID(), ...(await goalAndUser()), dimension: 'mood', score: 5 })],
      ['a check-in with an unknown source', 'CHK_check_ins_source', async () => insert('check_ins', { id: randomUUID(), ...(await goalAndUser()), dimension: 'energy', score: 5, source: 'bot' })],
      ['a check-in above its scale', 'CHK_check_ins_score', async () => insert('check_ins', { id: randomUUID(), ...(await goalAndUser()), dimension: 'energy', score: 11 })],
      ['a check-in below its scale', 'CHK_check_ins_score', async () => insert('check_ins', { id: randomUUID(), ...(await goalAndUser()), dimension: 'energy', score: 0 })],
      ['a check-in whose scale is empty', 'CHK_check_ins_scale', async () => insert('check_ins', { id: randomUUID(), ...(await goalAndUser()), dimension: 'energy', score: 5, scaleMin: 5, scaleMax: 5 })],
      ['an insight with an unknown status', 'CHK_session_insights_status', async () => insert('session_insights', { id: randomUUID(), sesionId: await newSession(), text: 't', status: 'maybe' })],
      ['a snapshot above 100 %', 'CHK_progress_snapshots_pct', async () => insert('progress_snapshots', { id: randomUUID(), goalId: await newGoal(), completionPct: 100.01, doneMilestones: 1, totalMilestones: 1 })],
      ['a snapshot with a negative percentage', 'CHK_progress_snapshots_pct', async () => insert('progress_snapshots', { id: randomUUID(), goalId: await newGoal(), completionPct: -1, doneMilestones: 0, totalMilestones: 1 })],
      ['a snapshot with a commitment rate above 1', 'CHK_progress_snapshots_rate', async () => insert('progress_snapshots', { id: randomUUID(), goalId: await newGoal(), completionPct: 10, doneMilestones: 1, totalMilestones: 2, commitmentRate: 1.5 })],
      ['a snapshot with more done than total milestones', 'CHK_progress_snapshots_counts', async () => insert('progress_snapshots', { id: randomUUID(), goalId: await newGoal(), completionPct: 10, doneMilestones: 3, totalMilestones: 2 })]
    ] as Array<[string, string, () => Promise<unknown>]>)('rejects %s', async (_what, constraint, attempt) => {
      await expect(attempt()).rejects.toThrow(constraint);
    });

    it('rejects rows that point at something that does not exist', async () => {
      const unknown = randomUUID();
      const goalId = await newGoal();
      await expect(insert('commitments', { id: randomUUID(), usuarioId: unknown, action: 'a' })).rejects.toThrow(/FK_commitments_usuario/);
      await expect(insert('commitments', { id: randomUUID(), usuarioId: user.id, goalId: unknown, action: 'a' })).rejects.toThrow(/FK_commitments_goal/);
      await expect(insert('commitments', { id: randomUUID(), usuarioId: user.id, sesionId: unknown, action: 'a' })).rejects.toThrow(/FK_commitments_sesion/);
      await expect(insert('commitment_events', { id: randomUUID(), commitmentId: unknown, type: 'note' })).rejects.toThrow(/FK_commitment_events_commitment/);
      await expect(insert('goal_milestones', { id: randomUUID(), goalId: unknown, title: 't' })).rejects.toThrow(/FK_goal_milestones_goal/);
      await expect(insert('check_ins', { id: randomUUID(), usuarioId: user.id, goalId: unknown, dimension: 'energy', score: 5 })).rejects.toThrow(/FK_check_ins_goal/);
      await expect(insert('check_ins', { id: randomUUID(), usuarioId: unknown, goalId, dimension: 'energy', score: 5 })).rejects.toThrow(/FK_check_ins_usuario/);
      await expect(insert('session_insights', { id: randomUUID(), sesionId: unknown, text: 't' })).rejects.toThrow(/FK_session_insights_sesion/);
      await expect(insert('progress_snapshots', { id: randomUUID(), goalId: unknown, completionPct: 0, doneMilestones: 0, totalMilestones: 0 })).rejects.toThrow(/FK_progress_snapshots_goal/);
      await expect(insert('analytics_events', { id: randomUUID(), usuarioId: unknown, name: 'x' })).rejects.toThrow(/FK_analytics_events_usuario/);
    });

    it('applies the documented defaults', async () => {
      const goalId = await newGoal();
      const commitment = (await AppDataSource.query('SELECT * FROM commitments WHERE id = $1', [await newCommitment()]))[0];
      expect(commitment).toMatchObject({ status: 'proposed', goalId: null, sesionId: null, dueAt: null, confidence: null });
      expect((await insert('commitment_events', { id: randomUUID(), commitmentId: commitment.id, type: 'note' })).evidenceType).toBe('self_report');
      expect(await insert('goal_milestones', { id: randomUUID(), goalId, title: 't' })).toMatchObject({ weight: 1, status: 'not_started', order: 0, completedAt: null });
      expect(await insert('check_ins', { id: randomUUID(), usuarioId: user.id, goalId, dimension: 'confidence', score: 7 })).toMatchObject({ scaleMin: 1, scaleMax: 10, source: 'periodic', question: null });
      expect(await insert('session_insights', { id: randomUUID(), sesionId: await newSession(), text: 't' })).toMatchObject({ status: 'proposed', decidedAt: null, goalId: null });
      expect(await insert('progress_snapshots', { id: randomUUID(), goalId, completionPct: 0, doneMilestones: 0, totalMilestones: 0 })).toMatchObject({ calcVersion: 1, commitmentRate: null });
      expect(await insert('analytics_events', { id: randomUUID(), usuarioId: user.id, name: 'x' })).toMatchObject({ props: {} });
    });

    it('accepts the boundaries of every range', async () => {
      const { usuarioId, goalId } = await goalAndUser();
      await insert('commitments', { id: randomUUID(), usuarioId, action: 'a', confidence: 1 });
      await insert('commitments', { id: randomUUID(), usuarioId, action: 'a', confidence: 10 });
      await insert('goal_milestones', { id: randomUUID(), goalId, title: 't', weight: 1000 });
      await insert('goal_milestones', { id: randomUUID(), goalId, title: 't', status: 'completed', completedAt: new Date() });
      await insert('check_ins', { id: randomUUID(), usuarioId, goalId, dimension: 'progress', score: 5, scaleMin: 0, scaleMax: 5 });
      await insert('progress_snapshots', { id: randomUUID(), goalId, completionPct: 100, doneMilestones: 2, totalMilestones: 2, commitmentRate: 1 });
      await insert('progress_snapshots', { id: randomUUID(), goalId, completionPct: 0, doneMilestones: 0, totalMilestones: 2, commitmentRate: 0 });
    });

    it('returns snapshot figures as numbers, not strings', async () => {
      const goalId = await newGoal();
      const saved = await AppDataSource.getRepository(ProgressSnapshot).save({
        id: randomUUID(),
        goalId,
        completionPct: 66.67,
        doneMilestones: 2,
        totalMilestones: 3,
        commitmentRate: 0.5,
        calcVersion: 1
      });
      const loaded = await AppDataSource.getRepository(ProgressSnapshot).findOneByOrFail({ id: saved.id });
      expect(loaded.completionPct).toBe(66.67);
      expect(loaded.commitmentRate).toBe(0.5);
    });
  });
});
