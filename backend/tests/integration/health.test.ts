import request from 'supertest';
import type { Express } from 'express';
import { buildTestApp, closeTestApp } from '../helpers/testApp';

describe('Health, info and error handling', () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await buildTestApp());
  });

  afterAll(async () => {
    await closeTestApp();
  });

  it.each(['/health', '/api/health'])('GET %s reports ok with a version', async path => {
    const res = await request(app).get(path);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(typeof res.body.uptime).toBe('number');
  });

  it('GET /api lists the available providers', async () => {
    const res = await request(app).get('/api');
    expect(res.status).toBe(200);
    expect(res.body.message).toContain('v2.0.0');
    expect(res.body.endpoints.providers).toEqual(['fake']);
  });

  it('unknown routes return a JSON 404', async () => {
    const res = await request(app).get('/definitely/not/a/route');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  it('malformed JSON bodies are a 400, not a 500', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
  });

  it('sends security headers (helmet)', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows the configured web origin through CORS', async () => {
    const res = await request(app).get('/health').set('Origin', 'http://localhost:5173');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it.each([
    ['GET', '/api/sessions/00000000-0000-0000-0000-000000000000'],
    ['POST', '/api/chat'],
    ['GET', '/api/goals/00000000-0000-0000-0000-000000000000']
  ])('%s %s requires authentication', async (method, path) => {
    const res = await (request(app) as any)[method.toLowerCase()](path);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('MISSING_AUTH');
  });
});
