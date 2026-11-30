import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from './helpers';

/** `/api/docs` and `/api/docs/json` are public by default; `API_DOCS=false` (config `apiDocs`) leaves them out. */
describe('API reference switch (API_DOCS)', () => {
  describe('default: on', () => {
    let t: TestContext;
    beforeAll(async () => {
      t = await createTestContext();
    });
    afterAll(() => t.close());

    it('serves the interactive reference and the OpenAPI document without a token', async () => {
      const page = await t.app.inject({ method: 'GET', url: '/api/docs' });
      expect(page.statusCode).toBe(200);
      expect(page.headers['content-type']).toMatch(/text\/html/);
      const spec = await t.app.inject({ method: 'GET', url: '/api/docs/json' });
      expect(spec.statusCode).toBe(200);
      expect(spec.json().openapi).toMatch(/^3\./);
      expect(spec.json().paths['/api/v1/health']).toBeDefined();
    });
  });

  describe('API_DOCS=false', () => {
    let t: TestContext;
    beforeAll(async () => {
      t = await createTestContext({ config: { apiDocs: false } });
    });
    afterAll(() => t.close());

    it('answers 404 for the reference, its OpenAPI document and its assets', async () => {
      for (const url of ['/api/docs', '/api/docs/', '/api/docs/json', '/api/docs/yaml', '/api/docs/static/index.html']) {
        const res = await t.app.inject({ method: 'GET', url });
        expect(res.statusCode, url).toBe(404);
        expect(res.json(), url).toMatchObject({ error: { code: 'not_found' } });
        expect(res.body, url).not.toContain('openapi');
      }
    });

    it('keeps the API itself working (validation and serialization included)', async () => {
      const health = await t.app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ status: 'ok' });
      const info = await t.app.inject({ method: 'GET', url: '/api/v1/system/info' });
      expect(info.statusCode).toBe(200);
      const invalid = await t.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'x' } });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe('validation_failed');
    });
  });
});
