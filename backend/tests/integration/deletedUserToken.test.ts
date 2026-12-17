import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { clearUserExistsCache, userStillExists } from '@/middleware/userExists';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

/**
 * A session token is a signed 24-hour pass. Once the account behind it is gone the pass must stop working,
 * whichever way the account disappeared. Everything here talks to the real database; nothing is mocked.
 */
describe('Session tokens of accounts that no longer exist', () => {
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
    clearUserExistsCache();
    user = await registerUser(app);
  });

  it('works while the account exists', async () => {
    const res = await request(app).get('/api/goals').set(bearer(user.token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('is refused with 401 right after the owner deletes the account, even though the token has not expired', async () => {
    expect((await request(app).get('/api/goals').set(bearer(user.token))).status).toBe(200);

    const del = await request(app).delete('/api/auth/account').set(bearer(user.token)).send({ currentPassword: user.password });
    expect(del.status).toBe(200);

    const after = await request(app).get('/api/goals').set(bearer(user.token));
    expect(after.status).toBe(401);
    expect(after.body.code).toBe('USER_NOT_FOUND');
  });

  it('is refused once the cached "exists" answer has expired, when the row was removed by someone else', async () => {
    const t0 = 1_000_000;
    expect(await userStillExists(user.id, t0)).toBe(true);
    await AppDataSource.query('DELETE FROM usuarios WHERE id = $1', [user.id]);

    // still inside the one-minute window the earlier answer stands...
    expect(await userStillExists(user.id, t0 + 59_000)).toBe(true);
    // ...and after it the database is asked again
    expect(await userStillExists(user.id, t0 + 61_000)).toBe(false);
  });

  it('never caches a "no": an id that does not exist is checked every time', async () => {
    const ghost = '00000000-0000-4000-8000-000000000000';
    expect(await userStillExists(ghost)).toBe(false);
    expect(await userStillExists(ghost)).toBe(false);
  });

  it('a failed lookup is an error, never an implicit "yes"', async () => {
    await expect(userStillExists('not-a-uuid')).rejects.toBeDefined();
  });

  it('other users are not affected by someone else deleting their account', async () => {
    const other = await registerUser(app);
    await request(app).delete('/api/auth/account').set(bearer(user.token)).send({ currentPassword: user.password });
    expect((await request(app).get('/api/goals').set(bearer(other.token))).status).toBe(200);
  });
});
