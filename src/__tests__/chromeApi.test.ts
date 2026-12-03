import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RUNTIME_INVALIDATED_ERROR,
  getRuntimeUnavailableReason,
  sendRuntimeMessage,
} from '../utils/chromeApi';

describe('chromeApi runtime handling', () => {
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  afterEach(() => {
    if (originalChrome === undefined) {
      delete (globalThis as { chrome?: unknown }).chrome;
    } else {
      (globalThis as { chrome?: unknown }).chrome = originalChrome;
    }
    vi.restoreAllMocks();
  });

  it('distinguishes invalidated extension context from missing chrome.runtime', async () => {
    delete (globalThis as { chrome?: unknown }).chrome;
    expect(getRuntimeUnavailableReason()).toContain('not available');

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: undefined,
        sendMessage: vi.fn(),
      },
    };
    expect(getRuntimeUnavailableReason()).toBe(RUNTIME_INVALIDATED_ERROR);

    const res = await sendRuntimeMessage({ type: 'GET_SETTINGS' });
    expect(res).toEqual({ ok: false, error: RUNTIME_INVALIDATED_ERROR });
  });

  it('retries once when MV3 service worker is waking up from idle', async () => {
    let calls = 0;
    const runtimeMock = {
      id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      lastError: null as { message?: string } | null,
      sendMessage: vi.fn((_msg: unknown, cb: (resp?: unknown) => void) => {
        calls += 1;
        if (calls === 1) {
          runtimeMock.lastError = {
            message: 'Could not establish connection. Receiving end does not exist.',
          };
          cb(undefined);
        } else {
          runtimeMock.lastError = null;
          cb({ ok: true, data: { status: 'ok' } });
        }
      }),
    };

    (globalThis as { chrome?: unknown }).chrome = { runtime: runtimeMock };

    const res = await sendRuntimeMessage({ type: 'CHECK_BACKEND_HEALTH' });
    expect(calls).toBe(2);
    expect(res).toEqual({ ok: true, data: { status: 'ok' } });
  });
});
