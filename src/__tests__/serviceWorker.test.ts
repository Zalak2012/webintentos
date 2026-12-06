import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRuntimeMessage, initializeDefaultSettings } from '../background/serviceWorker';
import { DEFAULT_SETTINGS, STORAGE_KEY_SETTINGS } from '../config/constants';

describe('background serviceWorker handlers', () => {
  const memoryStore: Record<string, unknown> = {};

  beforeEach(() => {
    for (const key of Object.keys(memoryStore)) {
      delete memoryStore[key];
    }

    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: memoryStore[key] }),
          set: async (items: Record<string, unknown>) => {
            Object.assign(memoryStore, items);
          },
        },
      },
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('initializes default settings without overwriting existing preferences', async () => {
    await initializeDefaultSettings();
    expect(memoryStore[STORAGE_KEY_SETTINGS]).toEqual(DEFAULT_SETTINGS);

    memoryStore[STORAGE_KEY_SETTINGS] = { isPanelOpen: true, isMinimized: true };
    await initializeDefaultSettings();
    expect(memoryStore[STORAGE_KEY_SETTINGS]).toEqual({
      isPanelOpen: true,
      isMinimized: true,
    });
  });

  it('handles GET_SETTINGS, UPDATE_SETTINGS, and CHECK_DOMAIN_SUPPORT messages', async () => {
    const initial = await handleRuntimeMessage({ type: 'GET_SETTINGS' });
    expect(initial).toEqual({ ok: true, data: DEFAULT_SETTINGS });

    const updated = await handleRuntimeMessage({
      type: 'UPDATE_SETTINGS',
      payload: { isMinimized: true },
    });
    expect(updated).toEqual({
      ok: true,
      data: { isPanelOpen: false, isMinimized: true },
    });

    const supported = await handleRuntimeMessage({
      type: 'CHECK_DOMAIN_SUPPORT',
      payload: { hostname: 'www.testingurl.dev', protocol: 'https:' },
    });
    expect(supported).toEqual({
      ok: true,
      data: {
        isSupported: true,
        isHttpProtocol: true,
        hostname: 'www.testingurl.dev',
        displayName: 'TestingURL.dev',
        status: 'supported',
      },
    });
  });

  it('forwards SEND_AGENT_MESSAGE to backend and returns validated placeholder response', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            status: 'placeholder',
            phase: 2,
            domain: 'testingurl.dev',
            receivedMessage: 'Find products under $50',
            reply: 'Placeholder response from WebIntentOS backend.',
            executed: false,
            timestamp: '2026-12-02T00:00:00.000Z',
          },
        }),
        { status: 200 },
      ),
    );

    const response = await handleRuntimeMessage({
      type: 'SEND_AGENT_MESSAGE',
      payload: {
        message: 'Find products under $50',
        domain: 'testingurl.dev',
      },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(response.ok).toBe(true);
    if (response.ok) {
      expect((response.data as { status: string; executed: boolean }).status).toBe('placeholder');
      expect((response.data as { executed: boolean }).executed).toBe(false);
    }
  });

  it('forwards INTERPRET_INTENT to /api/agent/interpret and returns validated workflow plan', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            success: true,
            model: '@cf/meta/llama-3.1-8b-instruct-fp8',
            intent: { category: 'navigate_page' },
            websiteContext: { domain: 'testingurl.dev' },
            workflow: { workflowId: 'wf_1', status: 'validated', executed: false },
            validation: { valid: true, status: 'validated' },
            clarification: null,
            timestamp: '2026-12-05T00:00:00.000Z',
          },
        }),
        { status: 200 },
      ),
    );

    const response = await handleRuntimeMessage({
      type: 'INTERPRET_INTENT',
      payload: {
        message: 'Open ecommerce catalog',
        domain: 'testingurl.dev',
        currentUrl: 'https://testingurl.dev/',
      },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(
        (response.data as { workflow: { status: string; executed: boolean } }).workflow.status,
      ).toBe('validated');
      expect(
        (response.data as { workflow: { executed: boolean } }).workflow.executed,
      ).toBe(false);
    }
  });

  it('forwards EXECUTE_WORKFLOW to /api/agent/execute', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            executionId: 'exec_sw_1',
            workflowId: 'wf_1',
            domain: 'testingurl.dev',
            status: 'Pending',
            requiresConfirmation: false,
            confirmationPrompt: null,
            sensitiveReasons: [],
            allowedUrls: ['https://testingurl.dev/scraping/pagination/page/1'],
            allowedSelectors: [],
            steps: [],
            validation: {
              valid: true,
              status: 'validated',
              reasons: [],
              issues: [],
              groundedPages: [],
              groundedSelectors: [],
              safetyChecksPassed: true,
            },
            timestamp: '2026-12-06T12:00:00.000Z',
          },
        }),
        { status: 200 },
      ),
    );

    const response = await handleRuntimeMessage({
      type: 'EXECUTE_WORKFLOW',
      payload: {
        domain: 'testingurl.dev',
        currentUrl: 'https://testingurl.dev/',
        workflow: {
          workflowId: 'wf_1',
          intent: 'navigate_page',
          targetWebsite: 'testingurl.dev',
          targetPage: {
            url: 'https://testingurl.dev/scraping/pagination/page/1',
            path: '/scraping/pagination/page/1',
            pageType: 'pagination_page',
            title: 'Pagination · page 1',
          },
          entities: [],
          constraints: { price: null, filters: [], sorting: null },
          requiredActions: [],
          expectedOutcome: 'Open pagination page 1.',
          status: 'validated',
          clarificationRequired: null,
          readyForExecutionPhase: 5,
          executed: false,
        },
      },
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:8787/api/agent/execute',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(response.ok).toBe(true);
    if (response.ok) {
      expect((response.data as { status: string }).status).toBe('Pending');
    }
  });
});
