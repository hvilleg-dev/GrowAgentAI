import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { ProgressSnapshot } from '@/database/entities';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

/** Behaviour of the Progress Engine REST API (F3.1) for the owner of the data. Ownership attacks: progressOwnership.test.ts. */
describe('Progress Engine API', () => {
  let app: Express;
  let user: RegisteredUser;
  let goalId: string;

  beforeAll(async () => {
    ({ app } = await buildTestApp());
  });
  afterAll(async () => {
    await closeTestApp();
  });
  beforeEach(async () => {
    await resetDatabase();
    user = await registerUser(app);
    goalId = (await call('post', '/api/goals', { description: 'Mi meta', goal: 'Mi meta' })).body.id;
  });

  const call = (verb: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object, as: RegisteredUser = user): request.Test => {
    const test = (request(app) as any)[verb](path).set(bearer(as.token)) as request.Test;
    return body === undefined ? test : test.send(body);
  };
  const count = async (table: string, where = 'TRUE', params: unknown[] = []): Promise<number> =>
    (await AppDataSource.query(`SELECT COUNT(*)::int AS n FROM "${table}" WHERE ${where}`, params))[0].n;
  const newCommitment = async (body: object = {}): Promise<any> => {
    const res = await call('post', '/api/commitments', { action: 'Llamar a mi jefe', ...body });
    expect(res.status).toBe(201);
    return res.body;
  };
  const eventsOf = async (id: string): Promise<any[]> => (await call('get', `/api/commitments/${id}/events`)).body;
  const FUTURE = '2031-05-01T10:00:00.000Z';
  const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();

  describe('commitments', () => {
    it('a commitment created by the user is accepted, belongs to the token user and starts its history', async () => {
      const created = await newCommitment({
        goalId,
        dueAt: FUTURE,
        successCriteria: 'Hecho el viernes',
        obstacle: 'Falta de tiempo',
        ifThenPlan: 'Si llego a casa, entonces llamo',
        confidence: 8
      });
      expect(created).toMatchObject({
        usuarioId: user.id,
        goalId,
        sesionId: null,
        action: 'Llamar a mi jefe',
        status: 'accepted',
        confidence: 8,
        successCriteria: 'Hecho el viernes',
        obstacle: 'Falta de tiempo',
        ifThenPlan: 'Si llego a casa, entonces llamo'
      });
      expect(new Date(created.dueAt).toISOString()).toBe(FUTURE);
      expect((await eventsOf(created.id)).map(event => [event.type, event.evidenceType])).toEqual([['accepted', 'self_report']]);
      expect((await call('get', `/api/commitments/${created.id}`)).body).toEqual(created);
    });

    it('a candidate can be created as proposed, and only the user can accept it', async () => {
      const proposed = await newCommitment({ status: 'proposed' });
      expect(proposed.status).toBe('proposed');
      expect((await call('patch', `/api/commitments/${proposed.id}`, { status: 'done' })).status).toBe(409);
      const accepted = await call('patch', `/api/commitments/${proposed.id}`, { status: 'accepted', note: 'Sí, lo haré' });
      expect(accepted.status).toBe(200);
      expect(accepted.body.status).toBe('accepted');
      expect((await eventsOf(proposed.id)).map(event => event.type)).toEqual(['proposed', 'accepted']);
    });

    it('takes the goal of the session, rejects a session of another goal, and ignores a goal deleted since', async () => {
      const session = (await call('post', '/api/sessions', { goalId })).body.id;
      expect((await newCommitment({ sesionId: session })).goalId).toBe(goalId);

      const otherGoal = (await call('post', '/api/goals', { description: 'Otra', goal: 'Otra' })).body.id;
      const mismatch = await call('post', '/api/commitments', { sesionId: session, goalId: otherGoal, action: 'x' });
      expect(mismatch.status).toBe(400);

      await call('delete', `/api/goals/${goalId}`);
      const orphan = await newCommitment({ sesionId: session });
      expect(orphan).toMatchObject({ sesionId: session, goalId: null });
    });

    it.each([
      ['a missing action', { action: undefined }],
      ['an empty action', { action: '   ' }],
      ['an action over 500 characters', { action: 'a'.repeat(501) }],
      ['confidence 0', { confidence: 0 }],
      ['confidence 11', { confidence: 11 }],
      ['a fractional confidence', { confidence: 7.5 }],
      ['a status other than proposed/accepted', { status: 'done' }],
      ['a malformed date', { dueAt: 'mañana' }],
      ['a malformed goal id', { goalId: 'no-es-uuid' }],
      ['a field the API does not own', { createdAt: '2020-01-01T00:00:00.000Z' }],
      ['a criteria over 1000 characters', { successCriteria: 'a'.repeat(1001) }]
    ])('rejects %s with 400 and stores nothing', async (_what, patch) => {
      const res = await call('post', '/api/commitments', { action: 'Hacer algo', ...patch });
      expect(res.status).toBe(400);
      expect(await count('commitments')).toBe(0);
    });

    // Written out on purpose (not read from the service) so a change to the rules shows up here.
    const ALLOWED: Record<string, string[]> = {
      proposed: ['accepted', 'discarded'],
      accepted: ['done', 'partial', 'skipped', 'rescheduled', 'discarded'],
      rescheduled: ['done', 'partial', 'skipped', 'rescheduled', 'discarded'],
      partial: ['done', 'rescheduled', 'discarded'],
      skipped: ['rescheduled', 'discarded'],
      done: [],
      discarded: []
    };
    const STATUSES = Object.keys(ALLOWED);
    const pairs = STATUSES.flatMap(from => STATUSES.map(to => [from, to, ALLOWED[from].includes(to)] as [string, string, boolean]));

    /** A commitment forced into `from` (the events table is append-only, the commitments table is not). */
    const commitmentIn = async (from: string): Promise<string> => {
      const { id } = await newCommitment();
      await AppDataSource.query('UPDATE commitments SET status = $1 WHERE id = $2', [from, id]);
      return id;
    };
    const expectOutcome = async (id: string, from: string, to: string, allowed: boolean, res: request.Response, eventsBefore: number) => {
      if (allowed) {
        expect(res.status).toBeLessThan(300);
        expect((await AppDataSource.query('SELECT status FROM commitments WHERE id = $1', [id]))[0].status).toBe(to);
        expect(await count('commitment_events')).toBe(eventsBefore + 1);
        expect((await eventsOf(id)).pop()).toMatchObject({ type: to, evidenceType: 'self_report' });
      } else {
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('CONFLICT_ERROR');
        expect(await count('commitment_events')).toBe(eventsBefore);
        expect((await AppDataSource.query('SELECT status FROM commitments WHERE id = $1', [id]))[0].status).toBe(from);
      }
    };

    // Through the events route no field is edited, so the transition table is the only rule that can say no.
    it.each(pairs)('POST event %s -> %s is allowed: %s', async (from, to, allowed) => {
      const id = await commitmentIn(from);
      const eventsBefore = await count('commitment_events');
      const res = await call('post', `/api/commitments/${id}/events`, to === 'rescheduled' ? { type: to, dueAt: FUTURE } : { type: to });
      await expectOutcome(id, from, to, allowed, res, eventsBefore);
    });

    it.each(pairs)('PATCH status %s -> %s is allowed: %s', async (from, to, allowed) => {
      const id = await commitmentIn(from);
      const eventsBefore = await count('commitment_events');
      // Rescheduling must carry the new date, which is also a field edit: from a closed commitment that is refused too.
      const res = await call('patch', `/api/commitments/${id}`, to === 'rescheduled' ? { status: to, dueAt: FUTURE } : { status: to });
      await expectOutcome(id, from, to, allowed, res, eventsBefore);
    });

    it('rescheduling needs a new date and applies it', async () => {
      const { id } = await newCommitment({ dueAt: FUTURE });
      expect((await call('patch', `/api/commitments/${id}`, { status: 'rescheduled' })).status).toBe(400);
      expect((await call('post', `/api/commitments/${id}/events`, { type: 'rescheduled' })).status).toBe(400);
      expect((await eventsOf(id)).map(event => event.type)).toEqual(['accepted']);

      const later = '2031-06-01T10:00:00.000Z';
      const res = await call('post', `/api/commitments/${id}/events`, { type: 'rescheduled', dueAt: later, note: 'Viaje' });
      expect(res.status).toBe(201);
      expect(new Date(res.body.commitment.dueAt).toISOString()).toBe(later);
      expect(res.body.commitment.status).toBe('rescheduled');
      expect(res.body.event).toMatchObject({ type: 'rescheduled', note: 'Viaje' });
    });

    it('edits fields of an open commitment, clears optional text with null, and refuses edits once it is closed', async () => {
      const { id } = await newCommitment({ obstacle: 'Ruido' });
      const edited = await call('patch', `/api/commitments/${id}`, { action: 'Llamar a mi jefa', obstacle: null, confidence: 5 });
      expect(edited.body).toMatchObject({ action: 'Llamar a mi jefa', obstacle: null, confidence: 5, status: 'accepted' });
      expect(await eventsOf(id)).toHaveLength(1); // editing fields is not a status change: no event

      await call('patch', `/api/commitments/${id}`, { status: 'done' });
      expect((await call('patch', `/api/commitments/${id}`, { action: 'Reescribir la historia' })).status).toBe(409);
      expect((await call('get', `/api/commitments/${id}`)).body.action).toBe('Llamar a mi jefa');
      expect((await call('post', `/api/commitments/${id}/events`, { type: 'note', note: 'Me sentó bien' })).status).toBe(201);
    });

    it('PATCH validates its body', async () => {
      const { id } = await newCommitment();
      for (const bad of [{}, { status: 'hecho' }, { note: 'sin estado' }, { evidenceType: 'self_report' }, { goalId }, { usuarioId: user.id }]) {
        expect({ bad, status: (await call('patch', `/api/commitments/${id}`, bad)).status }).toEqual({ bad, status: 400 });
      }
    });

    describe('events', () => {
      it('notes and status changes are appended, ordered by when they happened, and the reported date is kept', async () => {
        const { id } = await newCommitment();
        const earlier = daysAgo(3);
        await call('post', `/api/commitments/${id}/events`, { type: 'note', note: 'Primer intento', occurredAt: earlier });
        await call('post', `/api/commitments/${id}/events`, { type: 'partial', note: 'Solo la mitad' });
        const events = await eventsOf(id);
        expect(events.map(event => [event.type, event.note])).toEqual([
          ['note', 'Primer intento'],
          ['accepted', null],
          ['partial', 'Solo la mitad']
        ]);
        expect(events.every(event => event.evidenceType === 'self_report')).toBe(true);
        expect(new Date(events[0].occurredAt).toISOString()).toBe(earlier);
        expect((await call('get', `/api/commitments/${id}/events?limit=1&offset=1`)).body.map((event: any) => event.type)).toEqual(['accepted']);
      });

      it('the API only records self-reported evidence', async () => {
        const { id } = await newCommitment();
        for (const evidenceType of ['verified', 'recorded']) {
          expect((await call('post', `/api/commitments/${id}/events`, { type: 'done', evidenceType })).status).toBe(400);
          expect((await call('patch', `/api/commitments/${id}`, { status: 'done', evidenceType })).status).toBe(400);
        }
        expect((await call('get', `/api/commitments/${id}`)).body.status).toBe('accepted');
      });

      it.each([
        ['an unknown type', { type: 'borrado' }],
        ['a note without text', { type: 'note' }],
        ['a blank note', { type: 'note', note: '   ' }],
        ['a note over 1000 characters', { type: 'note', note: 'a'.repeat(1001) }],
        ['a date in the future', { type: 'note', note: 'x', occurredAt: FUTURE }],
        ['a malformed date', { type: 'note', note: 'x', occurredAt: 'ayer' }],
        ['an unknown field', { type: 'note', note: 'x', commitmentId: randomUUID() }]
      ])('rejects %s', async (_what, input) => {
        const { id } = await newCommitment();
        expect((await call('post', `/api/commitments/${id}/events`, input)).status).toBe(400);
        expect(await eventsOf(id)).toHaveLength(1);
      });

      it('a repeated "done" is a conflict, not a second event', async () => {
        const { id } = await newCommitment();
        expect((await call('post', `/api/commitments/${id}/events`, { type: 'done' })).status).toBe(201);
        expect((await call('post', `/api/commitments/${id}/events`, { type: 'done' })).status).toBe(409);
        expect((await eventsOf(id)).filter(event => event.type === 'done')).toHaveLength(1);
      });

      it('three simultaneous "done" end up as one event and two conflicts', async () => {
        const { id } = await newCommitment();
        const results = await Promise.all([
          call('post', `/api/commitments/${id}/events`, { type: 'done' }),
          call('post', `/api/commitments/${id}/events`, { type: 'done' }),
          call('post', `/api/commitments/${id}/events`, { type: 'done' })
        ]);
        expect(results.map(res => res.status).sort()).toEqual([201, 409, 409]);
        expect((await eventsOf(id)).filter(event => event.type === 'done')).toHaveLength(1);
      });

      it('a change that starts while another one holds the commitment waits for it and then sees the new status', async () => {
        const { id } = await newCommitment();
        const holder = AppDataSource.createQueryRunner();
        await holder.startTransaction();
        await holder.query('SELECT id FROM commitments WHERE id = $1 FOR UPDATE', [id]);
        const pending = call('post', `/api/commitments/${id}/events`, { type: 'done' }).then(res => res);
        await new Promise(resolve => setTimeout(resolve, 400));
        // Meanwhile "another request" finishes the commitment.
        await holder.query(`UPDATE commitments SET status = 'done' WHERE id = $1`, [id]);
        await holder.query(`INSERT INTO commitment_events (id, "commitmentId", type) VALUES (gen_random_uuid(), $1, 'done')`, [id]);
        await holder.commitTransaction();
        await holder.release();

        expect((await pending).status).toBe(409);
        expect(await count('commitment_events', `"commitmentId" = $1 AND type = 'done'`, [id])).toBe(1);
      });

      it('there is no route to edit or delete an event, or to delete a commitment', async () => {
        const { id } = await newCommitment();
        const eventId = (await eventsOf(id))[0].id;
        const before = await AppDataSource.query('SELECT * FROM commitment_events');
        for (const [verb, path] of [
          ['put', `/api/commitments/${id}/events/${eventId}`],
          ['patch', `/api/commitments/${id}/events/${eventId}`],
          ['delete', `/api/commitments/${id}/events/${eventId}`],
          ['delete', `/api/commitments/${id}/events`],
          ['put', `/api/commitments/${id}/events`],
          ['delete', `/api/commitments/${id}`],
          ['put', `/api/commitments/${id}`]
        ] as Array<['put' | 'patch' | 'delete', string]>) {
          expect({ verb, path, status: (await call(verb, path, {})).status }).toEqual({ verb, path, status: 404 });
        }
        expect(await AppDataSource.query('SELECT * FROM commitment_events')).toEqual(before);
        expect(await count('commitments')).toBe(1);
      });
    });

    describe('listing', () => {
      it('filters by status, goal, session and due date, newest first, with paging', async () => {
        const otherGoal = (await call('post', '/api/goals', { description: 'Otra', goal: 'Otra' })).body.id;
        const session = (await call('post', '/api/sessions', { goalId })).body.id;
        const first = await newCommitment({ goalId, dueAt: '2031-01-10T00:00:00.000Z', action: 'primero' });
        const second = await newCommitment({ goalId, sesionId: session, dueAt: '2031-02-10T00:00:00.000Z', action: 'segundo' });
        const third = await newCommitment({ goalId: otherGoal, dueAt: '2031-03-10T00:00:00.000Z', action: 'tercero', status: 'proposed' });
        const ids = async (query: string) => (await call('get', `/api/commitments${query}`)).body.map((c: any) => c.id);

        expect(await ids('')).toEqual([third.id, second.id, first.id]);
        expect(await ids('?status=proposed')).toEqual([third.id]);
        expect(await ids(`?goalId=${goalId}`)).toEqual([second.id, first.id]);
        expect(await ids(`?sesionId=${session}`)).toEqual([second.id]);
        expect(await ids('?dueBefore=2031-02-10T00:00:00.000Z')).toEqual([second.id, first.id]);
        expect(await ids('?dueAfter=2031-02-01T00:00:00.000Z&dueBefore=2031-02-28T00:00:00.000Z')).toEqual([second.id]);
        expect(await ids('?limit=1&offset=1')).toEqual([second.id]);
      });

      it.each(['?status=hecho', '?limit=0', '?limit=101', '?offset=-1', '?goalId=x', '?dueBefore=ayer', '?color=rojo'])(
        'rejects the query %s',
        async query => {
          expect((await call('get', `/api/commitments${query}`)).status).toBe(400);
        }
      );
    });
  });

  describe('milestones', () => {
    const milestone = async (body: object = {}): Promise<any> => {
      const res = await call('post', '/api/milestones', { goalId, title: 'Hito', ...body });
      expect(res.status).toBe(201);
      return res.body;
    };

    it('equal weights and consecutive positions by default; explicit weights and positions are kept', async () => {
      const a = await milestone({ title: 'A' });
      const b = await milestone({ title: 'B' });
      const c = await milestone({ title: 'C', weight: 3, order: 10 });
      expect([a, b, c].map(m => [m.weight, m.order, m.status, m.completedAt])).toEqual([
        [1, 0, 'not_started', null],
        [1, 1, 'not_started', null],
        [3, 10, 'not_started', null]
      ]);
      expect((await call('get', `/api/milestones?goalId=${goalId}`)).body.map((m: any) => m.title)).toEqual(['A', 'B', 'C']);
    });

    it('completing stamps completedAt, reopening clears it, other edits leave it alone', async () => {
      const { id } = await milestone();
      const done = (await call('patch', `/api/milestones/${id}`, { status: 'completed' })).body;
      expect(done.status).toBe('completed');
      expect(new Date(done.completedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);

      const renamed = (await call('patch', `/api/milestones/${id}`, { title: 'Nuevo nombre', weight: 2 })).body;
      expect(renamed).toMatchObject({ title: 'Nuevo nombre', weight: 2, status: 'completed', completedAt: done.completedAt });

      const reopened = (await call('patch', `/api/milestones/${id}`, { status: 'in_progress' })).body;
      expect(reopened).toMatchObject({ status: 'in_progress', completedAt: null });
    });

    it('filters by status, deletes, and is bounded per goal', async () => {
      const a = await milestone({ title: 'A' });
      await milestone({ title: 'B' });
      await call('patch', `/api/milestones/${a.id}`, { status: 'completed' });
      expect((await call('get', '/api/milestones?status=completed')).body.map((m: any) => m.id)).toEqual([a.id]);

      expect((await call('delete', `/api/milestones/${a.id}`)).status).toBe(200);
      expect((await call('get', `/api/milestones/${a.id}`)).status).toBe(404);
      expect(await count('goal_milestones')).toBe(1);

      const values = Array.from({ length: 49 }, (_, i) => `('${randomUUID()}', '${goalId}', 'h${i}', ${i + 2})`).join(', ');
      await AppDataSource.query(`INSERT INTO goal_milestones (id, "goalId", title, "order") VALUES ${values}`);
      expect((await call('post', '/api/milestones', { goalId, title: 'uno de más' })).status).toBe(409);
      expect(await count('goal_milestones')).toBe(50);
    });

    it.each([
      ['no title', { title: undefined }],
      ['a blank title', { title: '  ' }],
      ['weight 0', { weight: 0 }],
      ['weight 1001', { weight: 1001 }],
      ['a fractional weight', { weight: 1.5 }],
      ['no goal', { goalId: undefined }],
      ['a status on create', { status: 'completed' }],
      ['a completion date on create', { completedAt: daysAgo(1) }]
    ])('rejects %s on create', async (_what, patch) => {
      const res = await call('post', '/api/milestones', { goalId, title: 'Hito', ...patch });
      expect(res.status).toBe(400);
      expect(await count('goal_milestones')).toBe(0);
    });

    it('rejects an empty or unknown update, and a goal that does not exist', async () => {
      const { id } = await milestone();
      expect((await call('patch', `/api/milestones/${id}`, {})).status).toBe(400);
      expect((await call('patch', `/api/milestones/${id}`, { goalId: randomUUID() })).status).toBe(400);
      expect((await call('patch', `/api/milestones/${id}`, { status: 'hecho' })).status).toBe(400);
      expect((await call('post', '/api/milestones', { goalId: randomUUID(), title: 'x' })).status).toBe(404);
    });
  });

  describe('check-ins', () => {
    const checkIn = (body: object = {}) =>
      call('post', '/api/check-ins', { goalId, dimension: 'confidence', score: 7, question: '¿Cuánta confianza tienes?', ...body });

    it('stores the score with its scale, question and source (defaults 1-10, periodic)', async () => {
      const res = await checkIn();
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        usuarioId: user.id,
        goalId,
        dimension: 'confidence',
        score: 7,
        scaleMin: 1,
        scaleMax: 10,
        question: '¿Cuánta confianza tienes?',
        source: 'periodic'
      });
      const when = daysAgo(30);
      const custom = await checkIn({ dimension: 'energy', score: 5, scaleMin: 0, scaleMax: 5, source: 'baseline', recordedAt: when });
      expect(custom.body).toMatchObject({ scaleMin: 0, scaleMax: 5, source: 'baseline' });
      expect(new Date(custom.body.recordedAt).toISOString()).toBe(when);
    });

    it.each([
      ['a score above the scale', { score: 11 }],
      ['a score below the scale', { score: 0 }],
      ['a score outside a custom scale', { score: 6, scaleMin: 0, scaleMax: 5 }],
      ['an empty scale', { score: 5, scaleMin: 5, scaleMax: 5 }],
      ['an inverted scale', { score: 5, scaleMin: 8, scaleMax: 3 }],
      ['a fractional score', { score: 5.5 }],
      ['no question', { question: undefined }],
      ['an unknown dimension', { dimension: 'mood' }],
      ['an unknown source', { source: 'bot' }],
      ['a date in the future', { recordedAt: FUTURE }]
    ])('rejects %s', async (_what, patch) => {
      expect((await checkIn(patch)).status).toBe(400);
      expect(await count('check_ins')).toBe(0);
    });

    it('lists newest first and filters by dimension, source, goal and period; check-ins cannot be edited or deleted', async () => {
      const a = (await checkIn({ recordedAt: daysAgo(60) })).body;
      const b = (await checkIn({ dimension: 'energy', recordedAt: daysAgo(30), source: 'session' })).body;
      const c = (await checkIn({ recordedAt: daysAgo(1) })).body;
      const ids = async (query: string) => (await call('get', `/api/check-ins${query}`)).body.map((k: any) => k.id);
      expect(await ids('')).toEqual([c.id, b.id, a.id]);
      expect(await ids('?dimension=confidence')).toEqual([c.id, a.id]);
      expect(await ids('?source=session')).toEqual([b.id]);
      expect(await ids(`?goalId=${goalId}&from=${encodeURIComponent(daysAgo(45))}&to=${encodeURIComponent(daysAgo(15))}`)).toEqual([b.id]);
      expect((await call('get', `/api/check-ins/${a.id}`)).body).toEqual(a);
      expect((await call('put', `/api/check-ins/${a.id}`, {})).status).toBe(404);
      expect((await call('delete', `/api/check-ins/${a.id}`)).status).toBe(404);
    });
  });

  describe('insights', () => {
    let sesionId: string;
    beforeEach(async () => {
      sesionId = (await call('post', '/api/sessions', { goalId })).body.id;
    });
    const insight = async (body: object = {}): Promise<any> => {
      const res = await call('post', '/api/insights', { sesionId, text: 'Aprendí a pedir ayuda', ...body });
      expect(res.status).toBe(201);
      return res.body;
    };

    it('starts as a proposed candidate on the goal of the session', async () => {
      expect(await insight()).toMatchObject({ sesionId, goalId, status: 'proposed', decidedAt: null, text: 'Aprendí a pedir ayuda' });
    });

    it('propose -> confirm -> reject, with the decision date; a rejected insight is final', async () => {
      const { id } = await insight();
      const confirmed = (await call('patch', `/api/insights/${id}`, { status: 'confirmed' })).body;
      expect(confirmed.status).toBe('confirmed');
      expect(confirmed.decidedAt).not.toBeNull();
      expect((await call('patch', `/api/insights/${id}`, { status: 'confirmed' })).status).toBe(409);

      expect((await call('patch', `/api/insights/${id}`, { text: 'Aprendí a pedir ayuda a tiempo' })).body).toMatchObject({
        status: 'confirmed',
        text: 'Aprendí a pedir ayuda a tiempo'
      });
      expect((await call('patch', `/api/insights/${id}`, { status: 'rejected' })).body.status).toBe('rejected');
      expect((await call('patch', `/api/insights/${id}`, { status: 'confirmed' })).status).toBe(409);
      expect((await call('patch', `/api/insights/${id}`, { text: 'otra cosa' })).status).toBe(409);
      expect((await call('get', `/api/insights/${id}`)).body.status).toBe('rejected');
    });

    it('can be rejected straight away, and a user cannot set it back to proposed', async () => {
      const { id } = await insight();
      expect((await call('patch', `/api/insights/${id}`, { status: 'proposed' })).status).toBe(400);
      expect((await call('patch', `/api/insights/${id}`, { status: 'rejected' })).status).toBe(200);
    });

    it('lists by status, session and goal', async () => {
      const a = await insight({ text: 'uno' });
      const b = await insight({ text: 'dos' });
      await call('patch', `/api/insights/${b.id}`, { status: 'confirmed' });
      const ids = async (query: string) => (await call('get', `/api/insights${query}`)).body.map((i: any) => i.id);
      expect(await ids('?status=confirmed')).toEqual([b.id]);
      expect(await ids('?status=proposed')).toEqual([a.id]);
      expect((await ids(`?sesionId=${sesionId}&goalId=${goalId}`)).sort()).toEqual([a.id, b.id].sort());
    });

    it.each([
      ['no text', { text: undefined }, 400],
      ['blank text', { text: ' ' }, 400],
      ['text over 1000 characters', { text: 'a'.repeat(1001) }, 400],
      ['no session', { sesionId: undefined }, 400],
      ['a status on create', { status: 'confirmed' }, 400],
      ['a session that does not exist', { sesionId: randomUUID() }, 404]
    ])('rejects %s on create', async (_what, patch, expected) => {
      const res = await call('post', '/api/insights', { sesionId, text: 'x', ...patch });
      expect(res.status).toBe(expected);
      expect(await count('session_insights')).toBe(0);
    });
  });

  describe('progress snapshots (read-only)', () => {
    it('lists and reads snapshots with numeric figures, newest first, and offers no way to write them', async () => {
      const repo = AppDataSource.getRepository(ProgressSnapshot);
      const older = await repo.save({ id: randomUUID(), goalId, completionPct: 33.33, doneMilestones: 1, totalMilestones: 3, commitmentRate: null, calcVersion: 1, snapshotAt: new Date('2026-11-01T00:00:00Z') });
      const newer = await repo.save({ id: randomUUID(), goalId, completionPct: 66.67, doneMilestones: 2, totalMilestones: 3, commitmentRate: 0.75, calcVersion: 1, snapshotAt: new Date('2026-12-01T00:00:00Z') });

      const list = (await call('get', `/api/progress-snapshots?goalId=${goalId}`)).body;
      expect(list.map((s: any) => s.id)).toEqual([newer.id, older.id]);
      expect(list[0]).toMatchObject({ completionPct: 66.67, doneMilestones: 2, totalMilestones: 3, commitmentRate: 0.75, calcVersion: 1 });
      expect(list[1].commitmentRate).toBeNull();
      expect((await call('get', `/api/progress-snapshots/${older.id}`)).body.completionPct).toBe(33.33);
      expect((await call('get', '/api/progress-snapshots?to=2026-11-15T00:00:00.000Z')).body.map((s: any) => s.id)).toEqual([older.id]);

      for (const [verb, path] of [
        ['post', '/api/progress-snapshots'],
        ['put', `/api/progress-snapshots/${older.id}`],
        ['patch', `/api/progress-snapshots/${older.id}`],
        ['delete', `/api/progress-snapshots/${older.id}`]
      ] as Array<['post' | 'put' | 'patch' | 'delete', string]>) {
        expect({ verb, status: (await call(verb, path, {})).status }).toEqual({ verb, status: 404 });
      }
      expect(await count('progress_snapshots')).toBe(2);
    });
  });

  describe('analytics events', () => {
    it('records the event for the token user with the server time', async () => {
      const res = await call('post', '/api/analytics/events', { name: 'commitment.done', props: { goal: 'x', n: 2 } });
      expect(res.status).toBe(201);
      expect(Object.keys(res.body).sort()).toEqual(['at', 'id', 'name']);
      const [row] = await AppDataSource.query('SELECT * FROM analytics_events');
      expect(row).toMatchObject({ usuarioId: user.id, name: 'commitment.done', props: { goal: 'x', n: 2 } });
      expect(Math.abs(new Date(row.at).getTime() - Date.now())).toBeLessThan(60_000);
    });

    it('props are optional and default to an empty object', async () => {
      await call('post', '/api/analytics/events', { name: 'goal_created' });
      expect((await AppDataSource.query('SELECT props FROM analytics_events'))[0].props).toEqual({});
    });

    it.each([
      ['an uppercase name', { name: 'Goal_Created' }],
      ['a name with spaces', { name: 'goal created' }],
      ['a one-letter name', { name: 'g' }],
      ['a 65-character name', { name: `g${'a'.repeat(64)}` }],
      ['no name', {}],
      ['props that are not an object', { name: 'goal_created', props: 'texto' }],
      ['props over 2 KB', { name: 'goal_created', props: { blob: 'a'.repeat(3000) } }],
      ['a client-chosen time', { name: 'goal_created', at: '2020-01-01T00:00:00.000Z' }]
    ])('rejects %s', async (_what, body) => {
      expect((await call('post', '/api/analytics/events', body)).status).toBe(400);
      expect(await count('analytics_events')).toBe(0);
    });
  });

  describe('deleting a goal removes its progress data through the existing route', () => {
    it('milestones, check-ins and commitments with their events are gone, the user keeps the rest', async () => {
      const kept = await newCommitment({ action: 'sin meta' });
      const owned = await newCommitment({ goalId, action: 'con meta' });
      await call('post', `/api/commitments/${owned.id}/events`, { type: 'done' });
      await call('post', '/api/milestones', { goalId, title: 'Hito' });
      await call('post', '/api/check-ins', { goalId, dimension: 'progress', score: 4, question: '¿Cómo vas?' });

      expect((await call('delete', `/api/goals/${goalId}`)).status).toBe(200);

      expect((await call('get', `/api/commitments/${owned.id}`)).status).toBe(404);
      expect((await call('get', '/api/milestones')).body).toEqual([]);
      expect((await call('get', '/api/check-ins')).body).toEqual([]);
      expect(await count('commitment_events', '"commitmentId" = $1', [owned.id])).toBe(0);
      expect((await call('get', `/api/commitments/${kept.id}`)).status).toBe(200);
      expect(await eventsOf(kept.id)).toHaveLength(1);
    });
  });
});
