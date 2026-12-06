import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  authorizeWorkflowExecution,
  checkBackendHealth,
  getApiBaseUrl,
  interpretAgentIntent,
  sendAgentMessageToBackend,
} from '../services/backendClient';

describe('backendClient', () => {
  afterEach(() => {
    delete (globalThis as { __WEBINTENTOS_API_BASE_URL__?: string })
      .__WEBINTENTOS_API_BASE_URL__;
    vi.restoreAllMocks();
  });

  it('uses default localhost URL and validates configured URLs', () => {
    expect(getApiBaseUrl()).toBe('http://127.0.0.1:8787');

    (globalThis as { __WEBINTENTOS_API_BASE_URL__?: string }).__WEBINTENTOS_API_BASE_URL__ =
      'https://api.webintentos.workers.dev/';
    expect(getApiBaseUrl()).toBe('https://api.webintentos.workers.dev');

    (globalThis as { __WEBINTENTOS_API_BASE_URL__?: string }).__WEBINTENTOS_API_BASE_URL__ =
      'javascript:alert(1)';
    expect(getApiBaseUrl()).toBe('http://127.0.0.1:8787');
  });

  it('blocks unsupported domains locally without making network requests', async () => {
    const mockFetch = vi.fn();
    const result = await sendAgentMessageToBackend(
      'Find items',
      'www.google.com',
      mockFetch as unknown as typeof fetch,
    );

    expect(result.ok).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('sends validated requests and returns placeholder payload on success', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            status: 'placeholder',
            phase: 2,
            domain: 'testingurl.dev',
            receivedMessage: 'Compare available products.',
            reply: 'Placeholder response from WebIntentOS backend.',
            executed: false,
            timestamp: '2026-12-02T00:00:00.000Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const result = await sendAgentMessageToBackend(
      'Compare available products.',
      'testingurl.dev',
      mockFetch as unknown as typeof fetch,
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      ok: true,
      data: {
        status: 'placeholder',
        phase: 2,
        domain: 'testingurl.dev',
        receivedMessage: 'Compare available products.',
        reply: 'Placeholder response from WebIntentOS backend.',
        executed: false,
        timestamp: '2026-12-02T00:00:00.000Z',
      },
    });
  });

  it('handles HTTP errors and network failures gracefully without throwing', async () => {
    const httpErrFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          error: { code: 'UNSUPPORTED_DOMAIN', message: 'Domain rejected' },
        }),
        { status: 403 },
      ),
    );

    const errResult = await sendAgentMessageToBackend(
      'Test query',
      'testingurl.dev',
      httpErrFetch as unknown as typeof fetch,
    );
    expect(errResult).toEqual({ ok: false, error: 'Domain rejected' });

    const networkErrFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const netResult = await sendAgentMessageToBackend(
      'Test query',
      'testingurl.dev',
      networkErrFetch as unknown as typeof fetch,
    );
    expect(netResult.ok).toBe(false);
    if (!netResult.ok) {
      expect(netResult.error).toContain('Unable to reach the WebIntentOS backend');
    }
  });

  it('checks backend health cleanly', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            status: 'ok',
            service: 'webintentos-backend',
            version: '0.2.0-phase2',
            environment: 'development',
            timestamp: '2026-12-02T00:00:00.000Z',
          },
        }),
        { status: 200 },
      ),
    );

    const health = await checkBackendHealth(mockFetch as unknown as typeof fetch);
    expect(health.ok).toBe(true);
  });

  it('calls POST /api/agent/interpret and surfaces AI errorCode when unavailable', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          error: {
            code: 'AI_SERVICE_UNAVAILABLE',
            message: 'Workers AI binding unavailable.',
          },
        }),
        { status: 503 },
      ),
    );

    const res = await interpretAgentIntent(
      'Find products under 500',
      'testingurl.dev',
      'https://testingurl.dev/',
      mockFetch as unknown as typeof fetch,
    );

    expect(mockFetch).toHaveBeenCalledWith(
      'http://127.0.0.1:8787/api/agent/interpret',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(res).toEqual({
      ok: false,
      error: 'Workers AI binding unavailable.',
      errorCode: 'AI_SERVICE_UNAVAILABLE',
    });
  });

  it('blocks authorizeWorkflowExecution on unsupported domains locally', async () => {
    const mockFetch = vi.fn();
    const res = await authorizeWorkflowExecution(
      {
        workflowId: 'wf_1',
        intent: 'navigate_page',
        targetWebsite: 'testingurl.dev',
        targetPage: { url: null, path: null, pageType: null, title: null },
        entities: [],
        constraints: { price: null, filters: [], sorting: null },
        requiredActions: [],
        expectedOutcome: 'Test',
        status: 'validated',
        clarificationRequired: null,
        readyForExecutionPhase: 5,
        executed: false,
      },
      'www.google.com',
      'https://www.google.com/',
      false,
      mockFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
