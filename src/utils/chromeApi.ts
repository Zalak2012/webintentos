import {
  DEFAULT_SETTINGS,
  STORAGE_KEY_EXECUTION,
  STORAGE_KEY_PENDING_INSPECT,
  STORAGE_KEY_SETTINGS,
} from '../config/constants';
import type {
  AgentExecuteLogPayload,
  AgentExecutePreparePayload,
  AgentInterpretPayload,
  AgentMessagePayload,
  DomInspectionReport,
  DomInspectionResponseData,
  ExecutionAuditEntry,
  ExtensionMessage,
  ExtensionMessageResponse,
  ExtensionSettings,
  InterpretedIntent,
  PendingInspectionContext,
  WebsiteDiscoveryData,
  WebsiteStatusData,
  WorkflowExecutionState,
  WorkflowPlan,
} from '../types/extension';

export const RUNTIME_INVALIDATED_ERROR =
  'WebIntentOS was reloaded or updated. Please refresh this page to reconnect.';

/**
 * Checks whether the Chrome Extension runtime context is still active.
 * Protects content scripts against "Extension context invalidated" errors after updates.
 */
export function isExtensionContextValid(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

/**
 * Distinguishes an invalidated extension context (after reload/update on an open tab)
 * from a completely absent chrome.runtime environment.
 */
export function isExtensionContextInvalidated(): boolean {
  try {
    return (
      typeof chrome !== 'undefined' &&
      Boolean(chrome.runtime) &&
      !chrome.runtime.id
    );
  } catch {
    return true;
  }
}

export function getRuntimeUnavailableReason(): string | null {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime) {
      return 'Chrome extension runtime API is not available in this context.';
    }
    if (!chrome.runtime.id) {
      return RUNTIME_INVALIDATED_ERROR;
    }
    if (typeof chrome.runtime.sendMessage !== 'function') {
      return 'Chrome extension messaging API is unavailable.';
    }
    return null;
  } catch {
    return RUNTIME_INVALIDATED_ERROR;
  }
}

export function sanitizeSettings(raw: unknown): ExtensionSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SETTINGS };
  }
  const candidate = raw as Partial<ExtensionSettings>;
  return {
    isPanelOpen:
      typeof candidate.isPanelOpen === 'boolean'
        ? candidate.isPanelOpen
        : DEFAULT_SETTINGS.isPanelOpen,
    isMinimized:
      typeof candidate.isMinimized === 'boolean'
        ? candidate.isMinimized
        : DEFAULT_SETTINGS.isMinimized,
  };
}

export async function loadSettings(): Promise<ExtensionSettings> {
  if (!isExtensionContextValid() || !chrome.storage?.local) {
    return { ...DEFAULT_SETTINGS };
  }

  try {
    const result = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
    return sanitizeSettings(result[STORAGE_KEY_SETTINGS]);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(
  partial: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const next = sanitizeSettings({ ...current, ...partial });

  if (!isExtensionContextValid() || !chrome.storage?.local) {
    return next;
  }

  try {
    await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: next });
  } catch {
    // Graceful fallback in case storage is temporarily unavailable or context was invalidated.
  }

  return next;
}

function sendSingleRuntimeMessage<T = unknown>(
  message: ExtensionMessage,
): Promise<ExtensionMessageResponse<T>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response?: ExtensionMessageResponse<T>) => {
        const lastError = chrome.runtime.lastError;
        if (lastError) {
          resolve({ ok: false, error: lastError.message ?? 'Unknown runtime error' });
          return;
        }
        if (!response) {
          resolve({ ok: false, error: 'Empty response from service worker' });
          return;
        }
        resolve(response);
      });
    } catch (error) {
      resolve({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to send runtime message',
      });
    }
  });
}

function isTransientWakeupError(errorMessage: string): boolean {
  const lower = errorMessage.toLowerCase();
  return (
    lower.includes('receiving end does not exist') ||
    lower.includes('could not establish connection') ||
    lower.includes('message port closed')
  );
}

export async function sendRuntimeMessage<T = unknown>(
  message: ExtensionMessage,
): Promise<ExtensionMessageResponse<T>> {
  const unavailableReason = getRuntimeUnavailableReason();
  if (unavailableReason) {
    return { ok: false, error: unavailableReason };
  }

  const firstAttempt = await sendSingleRuntimeMessage<T>(message);
  if (firstAttempt.ok || !isTransientWakeupError(firstAttempt.error)) {
    return firstAttempt;
  }

  // Retry once after a brief delay in case the MV3 service worker was waking from idle.
  await new Promise((resolve) => setTimeout(resolve, 120));
  if (!isExtensionContextValid()) {
    return { ok: false, error: RUNTIME_INVALIDATED_ERROR };
  }
  return sendSingleRuntimeMessage<T>(message);
}

export async function submitAgentMessage(
  message: string,
  domain: string,
): Promise<ExtensionMessageResponse<AgentMessagePayload>> {
  return sendRuntimeMessage<AgentMessagePayload>({
    type: 'SEND_AGENT_MESSAGE',
    payload: { message, domain },
  });
}

export async function fetchWebsiteStatus(
  domain: string,
): Promise<ExtensionMessageResponse<WebsiteStatusData>> {
  return sendRuntimeMessage<WebsiteStatusData>({
    type: 'GET_WEBSITE_STATUS',
    payload: { domain },
  });
}

export async function triggerWebsiteDiscovery(
  domain: string,
): Promise<ExtensionMessageResponse<WebsiteDiscoveryData>> {
  return sendRuntimeMessage<WebsiteDiscoveryData>({
    type: 'DISCOVER_WEBSITE',
    payload: { domain },
  });
}

export async function triggerWebsiteRefresh(
  domain: string,
): Promise<ExtensionMessageResponse<WebsiteDiscoveryData>> {
  return sendRuntimeMessage<WebsiteDiscoveryData>({
    type: 'REFRESH_WEBSITE',
    payload: { domain },
  });
}

export async function sendWebsiteDomInspection(
  report: DomInspectionReport,
): Promise<ExtensionMessageResponse<DomInspectionResponseData>> {
  return sendRuntimeMessage<DomInspectionResponseData>({
    type: 'INSPECT_WEBSITE_DOM',
    payload: report,
  });
}

export async function submitAgentInterpret(
  message: string,
  domain: string,
  currentUrl?: string,
): Promise<ExtensionMessageResponse<AgentInterpretPayload>> {
  return sendRuntimeMessage<AgentInterpretPayload>({
    type: 'INTERPRET_INTENT',
    payload: { message, domain, currentUrl },
  });
}

export async function requestWorkflowExecution(
  workflow: WorkflowPlan,
  domain: string,
  currentUrl?: string,
  confirmSensitiveActions = false,
  auditContext?: { originalRequest?: string; detectedIntent?: InterpretedIntent },
): Promise<ExtensionMessageResponse<AgentExecutePreparePayload>> {
  return sendRuntimeMessage<AgentExecutePreparePayload>({
    type: 'EXECUTE_WORKFLOW',
    payload: {
      workflow,
      domain,
      currentUrl,
      confirmSensitiveActions,
      ...(auditContext?.originalRequest
        ? { originalRequest: auditContext.originalRequest }
        : {}),
      ...(auditContext?.detectedIntent
        ? { detectedIntent: auditContext.detectedIntent }
        : {}),
    },
  });
}

export async function fetchExecutionHistory(
  domain: string,
  limit = 10,
): Promise<ExtensionMessageResponse<{ domain: string; executions: ExecutionAuditEntry[] }>> {
  return sendRuntimeMessage({
    type: 'GET_EXECUTION_HISTORY',
    payload: { domain, limit },
  });
}

export async function reportWorkflowExecutionLog(
  payload: AgentExecuteLogPayload,
): Promise<
  ExtensionMessageResponse<{
    executionId: string;
    status: string;
    logCount: number;
    updatedAt: string;
  }>
> {
  return sendRuntimeMessage({
    type: 'REPORT_EXECUTION_LOG',
    payload,
  });
}

const MAX_EXECUTION_RESUME_AGE_MS = 120_000;

export async function loadExecutionState(): Promise<WorkflowExecutionState | null> {
  if (!isExtensionContextValid() || !chrome.storage?.local) {
    return null;
  }

  try {
    const result = await chrome.storage.local.get(STORAGE_KEY_EXECUTION);
    const candidate = result[STORAGE_KEY_EXECUTION] as Partial<WorkflowExecutionState> | undefined;
    if (
      !candidate ||
      typeof candidate !== 'object' ||
      typeof candidate.executionId !== 'string' ||
      typeof candidate.domain !== 'string' ||
      !candidate.workflow ||
      !Array.isArray(candidate.steps)
    ) {
      return null;
    }

    const updatedMs = Date.parse(candidate.updatedAt ?? '');
    if (
      candidate.status === 'Running' &&
      (!Number.isFinite(updatedMs) || Date.now() - updatedMs > MAX_EXECUTION_RESUME_AGE_MS)
    ) {
      return null;
    }

    return candidate as WorkflowExecutionState;
  } catch {
    return null;
  }
}

export async function saveExecutionState(state: WorkflowExecutionState): Promise<void> {
  if (!isExtensionContextValid() || !chrome.storage?.local) {
    return;
  }
  try {
    await chrome.storage.local.set({ [STORAGE_KEY_EXECUTION]: state });
  } catch {
    // Graceful fallback
  }
}

export async function clearExecutionState(): Promise<void> {
  if (!isExtensionContextValid() || !chrome.storage?.local) {
    return;
  }
  try {
    await chrome.storage.local.remove(STORAGE_KEY_EXECUTION);
  } catch {
    // Graceful fallback
  }
}

export async function loadPendingInspection(): Promise<PendingInspectionContext | null> {
  if (!isExtensionContextValid() || !chrome.storage?.local) {
    return null;
  }
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY_PENDING_INSPECT);
    const candidate = result[STORAGE_KEY_PENDING_INSPECT] as
      | Partial<PendingInspectionContext>
      | undefined;
    if (
      !candidate ||
      typeof candidate.domain !== 'string' ||
      typeof candidate.targetUrl !== 'string' ||
      typeof candidate.originalMessage !== 'string'
    ) {
      return null;
    }
    const ageMs = Date.now() - Date.parse(candidate.createdAt ?? '');
    if (!Number.isFinite(ageMs) || ageMs > MAX_EXECUTION_RESUME_AGE_MS) {
      return null;
    }
    return candidate as PendingInspectionContext;
  } catch {
    return null;
  }
}

export async function savePendingInspection(
  ctx: PendingInspectionContext,
): Promise<void> {
  if (!isExtensionContextValid() || !chrome.storage?.local) {
    return;
  }
  try {
    await chrome.storage.local.set({ [STORAGE_KEY_PENDING_INSPECT]: ctx });
  } catch {
    // Graceful fallback
  }
}

export async function clearPendingInspection(): Promise<void> {
  if (!isExtensionContextValid() || !chrome.storage?.local) {
    return;
  }
  try {
    await chrome.storage.local.remove(STORAGE_KEY_PENDING_INSPECT);
  } catch {
    // Graceful fallback
  }
}
