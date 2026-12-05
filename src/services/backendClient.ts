import {
  AI_INTERPRET_TIMEOUT_MS,
  BACKEND_REQUEST_TIMEOUT_MS,
  DEFAULT_API_BASE_URL,
} from '../config/constants';
import { detectWebsiteSupport, isHttpOrHttpsProtocol } from '../config/supportedDomains';
import type {
  AgentExecuteLogPayload,
  AgentExecutePreparePayload,
  AgentInterpretPayload,
  AgentMessagePayload,
  BackendHealthPayload,
  DomInspectionReport,
  DomInspectionResponseData,
  ExecutionAuditEntry,
  ExtensionMessageResponse,
  InterpretedIntent,
  WebsiteDiscoveryData,
  WebsiteStatusData,
  WorkflowPlan,
} from '../types/extension';

/**
 * Resolves and validates the configured backend API base URL without trailing slash.
 */
export function getApiBaseUrl(): string {
  const configured =
    typeof __WEBINTENTOS_API_BASE_URL__ === 'string' && __WEBINTENTOS_API_BASE_URL__.trim()
      ? __WEBINTENTOS_API_BASE_URL__.trim()
      : DEFAULT_API_BASE_URL;

  try {
    const parsed = new URL(configured);
    if (!isHttpOrHttpsProtocol(parsed.protocol)) {
      return DEFAULT_API_BASE_URL;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return DEFAULT_API_BASE_URL;
  }
}

interface BackendJsonEnvelope<T> {
  ok?: boolean;
  data?: T;
  error?: {
    code?: string;
    message?: string;
  };
}

function isValidAgentPayload(data: unknown): data is AgentMessagePayload {
  if (!data || typeof data !== 'object') {
    return false;
  }
  const candidate = data as Partial<AgentMessagePayload>;
  return (
    (candidate.status === 'placeholder' || candidate.status === 'active') &&
    typeof candidate.phase === 'number' &&
    typeof candidate.domain === 'string' &&
    typeof candidate.receivedMessage === 'string' &&
    typeof candidate.reply === 'string' &&
    typeof candidate.executed === 'boolean' &&
    typeof candidate.timestamp === 'string'
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs: number = BACKEND_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function sendAgentMessageToBackend(
  message: string,
  domain: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ExtensionMessageResponse<AgentMessagePayload>> {
  const trimmedMessage = message.trim();
  if (!trimmedMessage) {
    return { ok: false, error: 'Please enter a message before sending.' };
  }

  const detection = detectWebsiteSupport(domain, 'https:');
  if (!detection.isSupported) {
    return {
      ok: false,
      error: `Domain "${detection.hostname || domain}" is not supported yet.`,
    };
  }

  const endpoint = `${getApiBaseUrl()}/api/agent/message`;

  try {
    const response = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: trimmedMessage,
          domain: detection.hostname,
        }),
      },
      fetchImpl,
    );

    let parsed: BackendJsonEnvelope<AgentMessagePayload> | null = null;
    try {
      parsed = (await response.json()) as BackendJsonEnvelope<AgentMessagePayload>;
    } catch {
      parsed = null;
    }

    if (!response.ok || !parsed?.ok) {
      const serverMsg = parsed?.error?.message;
      return {
        ok: false,
        error: serverMsg || `Backend request failed (HTTP ${response.status}).`,
      };
    }

    if (!isValidAgentPayload(parsed.data)) {
      return {
        ok: false,
        error: 'Received an unexpected response format from the backend.',
      };
    }

    return { ok: true, data: parsed.data };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return {
        ok: false,
        error: 'Request timed out while waiting for the WebIntentOS backend.',
      };
    }
    return {
      ok: false,
      error:
        'Unable to reach the WebIntentOS backend. Ensure the local Worker is running and try again.',
    };
  }
}

export async function checkBackendHealth(
  fetchImpl: typeof fetch = fetch,
): Promise<ExtensionMessageResponse<BackendHealthPayload>> {
  const endpoint = `${getApiBaseUrl()}/api/health`;

  try {
    const response = await fetchWithTimeout(
      endpoint,
      {
        method: 'GET',
      },
      fetchImpl,
    );

    const parsed = (await response.json()) as BackendJsonEnvelope<BackendHealthPayload>;
    if (!response.ok || !parsed?.ok || !parsed.data) {
      return {
        ok: false,
        error: parsed?.error?.message || `Health check failed (HTTP ${response.status}).`,
      };
    }
    return { ok: true, data: parsed.data };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach the WebIntentOS backend health endpoint.',
    };
  }
}

async function requestWebsiteEndpoint<T>(
  path: string,
  init: RequestInit,
  domainForValidation: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = BACKEND_REQUEST_TIMEOUT_MS,
  errorLabel = 'Website intelligence request failed',
): Promise<ExtensionMessageResponse<T>> {
  const detection = detectWebsiteSupport(domainForValidation, 'https:');
  if (!detection.isSupported) {
    return {
      ok: false,
      error: `Domain "${detection.hostname || domainForValidation}" is not supported yet.`,
    };
  }

  const endpoint = `${getApiBaseUrl()}${path}`;
  try {
    const response = await fetchWithTimeout(endpoint, init, fetchImpl, timeoutMs);
    let parsed: BackendJsonEnvelope<T> | null = null;
    try {
      parsed = (await response.json()) as BackendJsonEnvelope<T>;
    } catch {
      parsed = null;
    }

    if (!response.ok || !parsed?.ok || parsed.data === undefined) {
      return {
        ok: false,
        error: parsed?.error?.message || `${errorLabel} (HTTP ${response.status}).`,
        errorCode: parsed?.error?.code,
      };
    }

    return { ok: true, data: parsed.data };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return {
        ok: false,
        error: 'Request timed out while waiting for the WebIntentOS backend.',
        errorCode: 'REQUEST_TIMEOUT',
      };
    }
    return {
      ok: false,
      error:
        'Unable to reach the WebIntentOS backend. Ensure the local Worker is running and try again.',
      errorCode: 'NETWORK_ERROR',
    };
  }
}

export async function getWebsiteStatus(
  domain: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ExtensionMessageResponse<WebsiteStatusData>> {
  const encodedDomain = encodeURIComponent(domain.trim().toLowerCase());
  return requestWebsiteEndpoint<WebsiteStatusData>(
    `/api/website/status?domain=${encodedDomain}`,
    { method: 'GET' },
    domain,
    fetchImpl,
  );
}

export async function discoverWebsite(
  domain: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ExtensionMessageResponse<WebsiteDiscoveryData>> {
  return requestWebsiteEndpoint<WebsiteDiscoveryData>(
    '/api/website/discover',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain }),
    },
    domain,
    fetchImpl,
  );
}

export async function refreshWebsite(
  domain: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ExtensionMessageResponse<WebsiteDiscoveryData>> {
  return requestWebsiteEndpoint<WebsiteDiscoveryData>(
    '/api/website/refresh',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain }),
    },
    domain,
    fetchImpl,
  );
}

export async function submitWebsiteDomInspection(
  report: DomInspectionReport,
  fetchImpl: typeof fetch = fetch,
): Promise<ExtensionMessageResponse<DomInspectionResponseData>> {
  let hostname = '';
  try {
    hostname = new URL(report.url).hostname;
  } catch {
    return { ok: false, error: 'Invalid page URL for DOM inspection.' };
  }

  return requestWebsiteEndpoint<DomInspectionResponseData>(
    '/api/website/inspect',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: report.url,
        title: report.title,
        elements: report.elements,
      }),
    },
    hostname,
    fetchImpl,
  );
}

export async function interpretAgentIntent(
  message: string,
  domain: string,
  currentUrl?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ExtensionMessageResponse<AgentInterpretPayload>> {
  const trimmedMessage = message.trim();
  if (!trimmedMessage) {
    return { ok: false, error: 'Please enter a message before sending.' };
  }

  return requestWebsiteEndpoint<AgentInterpretPayload>(
    '/api/agent/interpret',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: trimmedMessage,
        domain,
        ...(currentUrl ? { currentUrl } : {}),
      }),
    },
    domain,
    fetchImpl,
    AI_INTERPRET_TIMEOUT_MS,
    'Agent interpretation request failed',
  );
}

export async function authorizeWorkflowExecution(
  workflow: WorkflowPlan,
  domain: string,
  currentUrl?: string,
  confirmSensitiveActions = false,
  fetchImpl: typeof fetch = fetch,
  auditContext?: { originalRequest?: string; detectedIntent?: InterpretedIntent },
): Promise<ExtensionMessageResponse<AgentExecutePreparePayload>> {
  return requestWebsiteEndpoint<AgentExecutePreparePayload>(
    '/api/agent/execute',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workflow,
        domain,
        ...(currentUrl ? { currentUrl } : {}),
        confirmSensitiveActions,
        ...(auditContext?.originalRequest
          ? { originalRequest: auditContext.originalRequest }
          : {}),
        ...(auditContext?.detectedIntent
          ? { detectedIntent: auditContext.detectedIntent }
          : {}),
      }),
    },
    domain,
    fetchImpl,
    BACKEND_REQUEST_TIMEOUT_MS,
    'Workflow execution authorization failed',
  );
}

export async function getExecutionHistory(
  domain: string,
  limit = 10,
  fetchImpl: typeof fetch = fetch,
): Promise<ExtensionMessageResponse<{ domain: string; executions: ExecutionAuditEntry[] }>> {
  const encodedDomain = encodeURIComponent(domain.trim().toLowerCase());
  const safeLimit = Math.min(50, Math.max(1, Math.round(limit)));
  return requestWebsiteEndpoint<{ domain: string; executions: ExecutionAuditEntry[] }>(
    `/api/agent/executions?domain=${encodedDomain}&limit=${safeLimit}`,
    { method: 'GET' },
    domain,
    fetchImpl,
    BACKEND_REQUEST_TIMEOUT_MS,
    'Execution audit history request failed',
  );
}

export async function submitWorkflowExecutionLog(
  payload: AgentExecuteLogPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<
  ExtensionMessageResponse<{
    executionId: string;
    status: string;
    logCount: number;
    updatedAt: string;
  }>
> {
  return requestWebsiteEndpoint(
    '/api/agent/execute/log',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    payload.domain,
    fetchImpl,
    BACKEND_REQUEST_TIMEOUT_MS,
    'Workflow execution log failed',
  );
}
