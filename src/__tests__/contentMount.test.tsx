import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MOUNTED_ATTRIBUTE, ROOT_HOST_ID } from '../config/constants';
import { mountWebIntentOS } from '../content/index';

describe('Shadow DOM mounting and duplicate prevention', () => {
  beforeEach(() => {
    document.getElementById(ROOT_HOST_ID)?.remove();
    document.documentElement.removeAttribute(MOUNTED_ATTRIBUTE);
  });

  afterEach(() => {
    document.getElementById(ROOT_HOST_ID)?.remove();
    document.documentElement.removeAttribute(MOUNTED_ATTRIBUTE);
    vi.restoreAllMocks();
  });

  it('mounts inside an open Shadow DOM host with maximum z-index and non-blocking pointer-events', () => {
    const result = mountWebIntentOS(document);
    expect(result.mounted).toBe(true);
    expect(result.hostElement).toBeDefined();

    const host = document.getElementById(ROOT_HOST_ID);
    expect(host).not.toBeNull();
    expect(host?.style.zIndex).toBe('2147483647');
    expect(host?.style.pointerEvents).toBe('none');
    expect(host?.shadowRoot).not.toBeNull();
    expect(host?.shadowRoot?.querySelector('style')).not.toBeNull();

    result.root?.unmount();
  });

  it('prevents duplicate widget injection when invoked multiple times', () => {
    const first = mountWebIntentOS(document);
    const second = mountWebIntentOS(document);

    expect(first.mounted).toBe(true);
    expect(second.mounted).toBe(false);
    expect(second.reason).toBe('Already mounted');
    expect(document.querySelectorAll(`#${ROOT_HOST_ID}`)).toHaveLength(1);

    first.root?.unmount();
  });

  it('handles initialization errors gracefully without throwing', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fakeDoc = {
      location: { protocol: 'https:' },
      documentElement: document.documentElement,
      getElementById: () => null,
      createElement: () => {
        throw new Error('DOM write blocked');
      },
    } as unknown as Document;

    const result = mountWebIntentOS(fakeDoc);
    expect(result.mounted).toBe(false);
    expect(result.reason).toBe('DOM write blocked');
    expect(consoleSpy).toHaveBeenCalled();
  });
});
