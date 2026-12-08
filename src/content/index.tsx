import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MOUNTED_ATTRIBUTE, ROOT_HOST_ID } from '../config/constants';
import { isHttpOrHttpsProtocol } from '../config/supportedDomains';
import { App } from './App';
import shadowStyles from './shadowStyles.css?inline';

export interface MountResult {
  mounted: boolean;
  reason?: string;
  hostElement?: HTMLElement;
  root?: Root;
}

/**
 * Mounts the WebIntentOS floating widget inside an isolated Shadow DOM container.
 * Guards against duplicate injection, non-HTTP(S) documents, and initialization errors.
 */
export function mountWebIntentOS(targetDocument: Document = document): MountResult {
  try {
    const protocol = targetDocument.location?.protocol ?? window.location.protocol;
    if (!isHttpOrHttpsProtocol(protocol)) {
      return { mounted: false, reason: 'Unsupported protocol' };
    }

    const parent = targetDocument.documentElement ?? targetDocument.body;
    if (!parent) {
      return { mounted: false, reason: 'Missing document root element' };
    }

    const existingHost = targetDocument.getElementById(ROOT_HOST_ID);
    if (existingHost) {
      return { mounted: false, reason: 'Already mounted' };
    }

    const host = targetDocument.createElement('div');
    host.id = ROOT_HOST_ID;
    host.setAttribute(MOUNTED_ATTRIBUTE, 'true');
    host.style.position = 'fixed';
    host.style.bottom = '0';
    host.style.right = '0';
    host.style.width = '0';
    host.style.height = '0';
    host.style.overflow = 'visible';
    host.style.zIndex = '2147483647';
    host.style.pointerEvents = 'none';

    const shadowRoot = host.attachShadow({ mode: 'open' });

    const styleElement = targetDocument.createElement('style');
    styleElement.textContent = shadowStyles;
    shadowRoot.appendChild(styleElement);

    const mountPoint = targetDocument.createElement('div');
    mountPoint.id = 'webintentos-shadow-app';
    shadowRoot.appendChild(mountPoint);

    parent.appendChild(host);

    const root = createRoot(mountPoint);
    root.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );

    return { mounted: true, hostElement: host, root };
  } catch (error) {
    console.error('[WebIntentOS] Extension initialization failed:', error);
    return {
      mounted: false,
      reason: error instanceof Error ? error.message : 'Initialization error',
    };
  }
}

const globalProcess = (
  globalThis as { process?: { env?: { VITEST?: unknown } } }
).process;

const isVitestRuntime = Boolean(globalProcess?.env?.VITEST);

if (!isVitestRuntime && typeof document !== 'undefined' && typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      mountWebIntentOS(document);
    });
  } else {
    mountWebIntentOS(document);
  }
}
