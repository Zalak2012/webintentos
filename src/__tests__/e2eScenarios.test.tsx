import { act, fireEvent, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MOUNTED_ATTRIBUTE,
  PHASE_4_NOTICE,
  ROOT_HOST_ID,
  UNSUPPORTED_SITE_COPY,
} from '../config/constants';
import { mountWebIntentOS } from '../content/index';

function setMockUrl(url: string) {
  const parsed = new URL(url);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      href: parsed.href,
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
    },
  });
}

function getShadowContainer(): HTMLElement {
  const host = document.getElementById(ROOT_HOST_ID);
  expect(host).not.toBeNull();
  expect(host?.shadowRoot).not.toBeNull();
  const mountPoint = host!.shadowRoot!.getElementById('webintentos-shadow-app');
  expect(mountPoint).not.toBeNull();
  return mountPoint as HTMLElement;
}

describe('Phase 1 & 2 end-to-end scenarios inside Shadow DOM', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    document.getElementById(ROOT_HOST_ID)?.remove();
    document.documentElement.removeAttribute(MOUNTED_ATTRIBUTE);
  });

  afterEach(() => {
    document.getElementById(ROOT_HOST_ID)?.remove();
    document.documentElement.removeAttribute(MOUNTED_ATTRIBUTE);
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
  });

  it('scenario 1 & 2: works on https://testingurl.dev/ and https://www.testingurl.dev/ with open, close, reopen', async () => {
    for (const url of ['https://testingurl.dev/', 'https://www.testingurl.dev/']) {
      document.getElementById(ROOT_HOST_ID)?.remove();
      setMockUrl(url);

      let result!: ReturnType<typeof mountWebIntentOS>;
      await act(async () => {
        result = mountWebIntentOS(document);
      });
      expect(result.mounted).toBe(true);

      const shadowDom = within(getShadowContainer());
      const launcher = shadowDom.getByTestId('floating-launcher-button');
      expect(launcher).toBeInTheDocument();

      // Click widget to open assistant panel
      await act(async () => {
        fireEvent.click(launcher);
      });
      expect(shadowDom.getByTestId('supported-assistant-panel')).toBeInTheDocument();
      expect(shadowDom.getByTestId('connection-status')).toHaveTextContent('TestingURL.dev');
      expect(shadowDom.getByTestId('website-intelligence-section')).toBeInTheDocument();
      expect(shadowDom.getByTestId('phase-4-notice')).toHaveTextContent(PHASE_4_NOTICE);

      // Close panel
      await act(async () => {
        fireEvent.click(shadowDom.getByRole('button', { name: 'Close panel' }));
      });
      expect(shadowDom.queryByTestId('supported-assistant-panel')).not.toBeInTheDocument();

      // Reopen panel
      await act(async () => {
        fireEvent.click(launcher);
      });
      expect(shadowDom.getByTestId('supported-assistant-panel')).toBeInTheDocument();

      await act(async () => {
        result.root?.unmount();
      });
    }
  });

  it('scenario 3 & 4: shows Coming Soon on Google without inspecting page content and survives refresh', async () => {
    setMockUrl('https://www.google.com/');
    document.body.innerHTML = '<div id="sensitive-page-content">Private search text</div>';
    const sensitiveNode = document.getElementById('sensitive-page-content')!;
    const textContentSpy = vi.spyOn(sensitiveNode, 'textContent', 'get');

    let firstMount!: ReturnType<typeof mountWebIntentOS>;
    await act(async () => {
      firstMount = mountWebIntentOS(document);
    });
    expect(firstMount.mounted).toBe(true);

    const shadowDom1 = within(getShadowContainer());
    await act(async () => {
      fireEvent.click(shadowDom1.getByTestId('floating-launcher-button'));
    });

    const unsupportedPanel = shadowDom1.getByTestId('unsupported-site-panel');
    expect(unsupportedPanel).toHaveTextContent(UNSUPPORTED_SITE_COPY.heading);
    expect(unsupportedPanel).toHaveTextContent(UNSUPPORTED_SITE_COPY.subheading);
    expect(shadowDom1.getByTestId('coming-soon-badge')).toHaveTextContent(
      UNSUPPORTED_SITE_COPY.statusLabel,
    );
    expect(textContentSpy).not.toHaveBeenCalled();

    // Simulate page refresh (tear down DOM host and re-mount content script)
    await act(async () => {
      firstMount.root?.unmount();
    });
    document.getElementById(ROOT_HOST_ID)?.remove();
    document.documentElement.removeAttribute(MOUNTED_ATTRIBUTE);

    let afterRefreshMount!: ReturnType<typeof mountWebIntentOS>;
    await act(async () => {
      afterRefreshMount = mountWebIntentOS(document);
    });
    expect(afterRefreshMount.mounted).toBe(true);
    expect(document.querySelectorAll(`#${ROOT_HOST_ID}`)).toHaveLength(1);

    const shadowDom2 = within(getShadowContainer());
    await act(async () => {
      fireEvent.click(shadowDom2.getByTestId('floating-launcher-button'));
    });
    expect(shadowDom2.getByTestId('unsupported-site-panel')).toBeInTheDocument();

    await act(async () => {
      afterRefreshMount.root?.unmount();
    });
    document.body.innerHTML = '';
  });
});
