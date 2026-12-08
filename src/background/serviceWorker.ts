import { DEFAULT_SETTINGS, STORAGE_KEY_SETTINGS } from '../config/constants';
import { detectWebsiteSupport } from '../config/supportedDomains';
import {
  authorizeWorkflowExecution,
  checkBackendHealth,
  discoverWebsite,
  getExecutionHistory,
  getWebsiteStatus,
  interpretAgentIntent,
  refreshWebsite,
  sendAgentMessageToBackend,
  submitWebsiteDomInspection,
  submitWorkflowExecutionLog,
} from '../services/backendClient';
import type {
  ExtensionMessage,
  ExtensionMessageResponse,
  ExtensionSettings,
} from '../types/extension';
import { sanitizeSettings } from '../utils/chromeApi';

/**
 * Ensures initial extension settings exist in chrome.storage.local without
 * overwriting user preferences across extension updates.
 */
export async function initializeDefaultSettings(): Promise<void> {
  try {
    const existing = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
    if (!existing[STORAGE_KEY_SETTINGS]) {
      await chrome.storage.local.set({
        [STORAGE_KEY_SETTINGS]: { ...DEFAULT_SETTINGS },
      });
    }
  } catch (error) {
    console.error('[WebIntentOS] Failed to initialize default settings:', error);
  }
}

/**
 * Handles typed messages from content scripts.
 */
export async function handleRuntimeMessage(
  message: ExtensionMessage,
): Promise<ExtensionMessageResponse> {
  try {
    switch (message.type) {
      case 'GET_SETTINGS': {
        const stored = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
        const settings = sanitizeSettings(stored[STORAGE_KEY_SETTINGS]);
        return { ok: true, data: settings };
      }

      case 'UPDATE_SETTINGS': {
        const stored = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
        const current = sanitizeSettings(stored[STORAGE_KEY_SETTINGS]);
        const next: ExtensionSettings = sanitizeSettings({
          ...current,
          ...message.payload,
        });
        await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: next });
        return { ok: true, data: next };
      }

      case 'CHECK_DOMAIN_SUPPORT': {
        const result = detectWebsiteSupport(
          message.payload.hostname,
          message.payload.protocol ?? 'https:',
        );
        return { ok: true, data: result };
      }

      case 'SEND_AGENT_MESSAGE': {
        return await sendAgentMessageToBackend(
          message.payload.message,
          message.payload.domain,
        );
      }

      case 'INTERPRET_INTENT': {
        return await interpretAgentIntent(
          message.payload.message,
          message.payload.domain,
          message.payload.currentUrl,
        );
      }

      case 'EXECUTE_WORKFLOW': {
        return await authorizeWorkflowExecution(
          message.payload.workflow,
          message.payload.domain,
          message.payload.currentUrl,
          Boolean(message.payload.confirmSensitiveActions),
          fetch,
          {
            originalRequest: message.payload.originalRequest,
            detectedIntent: message.payload.detectedIntent,
          },
        );
      }

      case 'REPORT_EXECUTION_LOG': {
        return await submitWorkflowExecutionLog(message.payload);
      }

      case 'GET_EXECUTION_HISTORY': {
        return await getExecutionHistory(
          message.payload.domain,
          message.payload.limit ?? 10,
        );
      }

      case 'CHECK_BACKEND_HEALTH': {
        return await checkBackendHealth();
      }

      case 'GET_WEBSITE_STATUS': {
        return await getWebsiteStatus(message.payload.domain);
      }

      case 'DISCOVER_WEBSITE': {
        return await discoverWebsite(message.payload.domain);
      }

      case 'REFRESH_WEBSITE': {
        return await refreshWebsite(message.payload.domain);
      }

      case 'INSPECT_WEBSITE_DOM': {
        return await submitWebsiteDomInspection(message.payload);
      }

      default:
        return { ok: false, error: 'Unsupported message type' };
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Service worker error',
    };
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
  chrome.runtime.onInstalled?.addListener(() => {
    void initializeDefaultSettings();
  });

  chrome.runtime.onMessage?.addListener((message: ExtensionMessage, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') {
      return false;
    }

    void handleRuntimeMessage(message).then(sendResponse);
    return true;
  });

  chrome.action?.onClicked.addListener((tab) => {
    if (typeof tab.id !== 'number') {
      return;
    }
    const toggleMessage: ExtensionMessage = { type: 'TOGGLE_PANEL' };
    chrome.tabs.sendMessage(tab.id, toggleMessage).catch(() => {
      // Expected on restricted browser pages (e.g., chrome:// or Chrome Web Store) where content scripts cannot run.
    });
  });
}
