import { describe, expect, it } from 'vitest';
import worker from '../index';
import type { WorkerEnv } from '../types';

const BASE_URL = 'https://webintentos-backend.local';

async function sendRequest(
  path: string,
  init: RequestInit = {},
  env: WorkerEnv = {},
): Promise<Response> {
  const request = new Request(`${BASE_URL}${path}`, init);
  return worker.fetch(request, env);
}

describe('WebIntentOS Cloudflare Worker (Phase 2)', () => {
  describe('GET /api/health', () => {
    it('returns backend health status and version', async () => {
      const response = await sendRequest('/api/health', { method: 'GET' });
      expect(response.status).toBe(200);

      const json = (await response.json()) as {
        ok: boolean;
        data: { status: string; service: string; version: string; environment: string };
      };
      expect(json.ok).toBe(true);
      expect(json.data.status).toBe('ok');
      expect(json.data.service).toBe('webintentos-backend');
      expect(json.data.version).toBe('0.4.0-phase4');
      expect(json.data.environment).toBe('development');
    });

    it('rejects non-GET methods with 405', async () => {
      const response = await sendRequest('/api/health', { method: 'POST' });
      expect(response.status).toBe(405);
      const json = (await response.json()) as { ok: false; error: { code: string } };
      expect(json.ok).toBe(false);
      expect(json.error.code).toBe('METHOD_NOT_ALLOWED');
    });
  });

  describe('POST /api/agent/message', () => {
    it('validates and returns a Phase 2 placeholder response for supported domains', async () => {
      for (const domain of ['testingurl.dev', 'www.testingurl.dev', 'TestingURL.dev']) {
        const response = await sendRequest('/api/agent/message', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: 'Find products under $50',
            domain,
          }),
        });

        expect(response.status).toBe(200);
        const json = (await response.json()) as {
          ok: boolean;
          data: {
            status: string;
            phase: number;
            domain: string;
            receivedMessage: string;
            reply: string;
            executed: boolean;
          };
        };

        expect(json.ok).toBe(true);
        expect(json.data.status).toBe('placeholder');
        expect(json.data.phase).toBe(2);
        expect(json.data.domain).toBe(domain.toLowerCase());
        expect(json.data.receivedMessage).toBe('Find products under $50');
        expect(json.data.executed).toBe(false);
        expect(json.data.reply).toContain('Placeholder response');
      }
    });

    it('rejects unsupported domains with 403 UNSUPPORTED_DOMAIN', async () => {
      const response = await sendRequest('/api/agent/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'Search this site',
          domain: 'www.google.com',
        }),
      });

      expect(response.status).toBe(403);
      const json = (await response.json()) as { ok: false; error: { code: string } };
      expect(json.ok).toBe(false);
      expect(json.error.code).toBe('UNSUPPORTED_DOMAIN');
    });

    it('rejects empty messages, invalid JSON, and non-JSON media types', async () => {
      const emptyMsg = await sendRequest('/api/agent/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '   ', domain: 'testingurl.dev' }),
      });
      expect(emptyMsg.status).toBe(400);

      const invalidJson = await sendRequest('/api/agent/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not-valid-json',
      });
      expect(invalidJson.status).toBe(400);

      const wrongMediaType = await sendRequest('/api/agent/message', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'hello',
      });
      expect(wrongMediaType.status).toBe(415);
    });
  });

  describe('CORS and routing security', () => {
    it('allows configured dev and extension origins and blocks unknown web origins', async () => {
      const extOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
      const allowedResp = await sendRequest('/api/health', {
        method: 'GET',
        headers: { Origin: extOrigin },
      });
      expect(allowedResp.status).toBe(200);
      expect(allowedResp.headers.get('Access-Control-Allow-Origin')).toBe(extOrigin);

      const blockedResp = await sendRequest('/api/health', {
        method: 'GET',
        headers: { Origin: 'https://evil.example.com' },
      });
      expect(blockedResp.status).toBe(403);
      expect(blockedResp.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });

    it('restricts extension origins when ALLOWED_EXTENSION_IDS is configured', async () => {
      const env: WorkerEnv = {
        APP_ENV: 'production',
        ALLOW_DEV_EXTENSION_ORIGINS: 'false',
        ALLOWED_EXTENSION_IDS: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      };

      const matching = await sendRequest(
        '/api/health',
        {
          method: 'OPTIONS',
          headers: { Origin: 'chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
        },
        env,
      );
      expect(matching.status).toBe(204);

      const nonMatching = await sendRequest(
        '/api/health',
        {
          method: 'GET',
          headers: { Origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
        },
        env,
      );
      expect(nonMatching.status).toBe(403);
    });

    it('returns 404 for unknown routes', async () => {
      const response = await sendRequest('/api/unknown', { method: 'GET' });
      expect(response.status).toBe(404);
    });
  });
});
