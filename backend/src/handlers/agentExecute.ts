import { resolveCanonicalWebsiteDomain } from '../config/env';
import {
  getWorkflowExecutionHistory,
  prepareWorkflowExecution,
  recordWorkflowExecutionLog,
} from '../services/workflowExecutionService';
import type {
  AgentExecuteLogRequest,
  ExecutionLogEntry,
  ExecutionStatus,
  InterpretedIntent,
  RecoveryAttemptRecord,
  RuntimeConfig,
  UserApprovalRecord,
  VerificationCheckRecord,
  WorkerEnv,
  WorkflowPlan,
} from '../types';
import { HttpError, jsonSuccess } from '../utils/response';
import { validateCrawlUrl } from '../utils/urlSecurity';
import { normalizeDomain } from '../utils/validation';

const VALID_EXECUTION_STATUSES = new Set<ExecutionStatus>([
  'Pending',
  'Running',
  'Completed',
  'Failed',
  'Needs User Input',
]);

function requireDb(env: WorkerEnv): D1Database {
  if (!env.DB) {
    throw new HttpError(
      503,
      'D1_NOT_CONFIGURED',
      'Cloudflare D1 database binding "DB" is not configured.',
    );
  }
  return env.DB;
}

async function parseJsonBody(request: Request): Promise<Record<string, unknown>> {
  const contentType = request.headers.get('Content-Type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new HttpError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Content-Type must be application/json.',
    );
  }

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

function validateSupportedDomain(rawDomain: unknown, config: RuntimeConfig): string {
  if (typeof rawDomain !== 'string' || !rawDomain.trim()) {
    throw new HttpError(400, 'INVALID_DOMAIN', 'Field "domain" must be a non-empty string.');
  }
  const normalized = normalizeDomain(rawDomain);
  if (!config.supportedDomains.includes(normalized)) {
    throw new HttpError(
      403,
      'UNSUPPORTED_DOMAIN',
      `Domain "${normalized}" is not supported by WebIntentOS.`,
    );
  }
  return resolveCanonicalWebsiteDomain(normalized, config.supportedDomains);
}

export async function handleAgentExecute(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const db = requireDb(env);
  const body = await parseJsonBody(request);
  const domain = validateSupportedDomain(body.domain, config);

  if (!body.workflow || typeof body.workflow !== 'object' || Array.isArray(body.workflow)) {
    throw new HttpError(400, 'INVALID_WORKFLOW', 'Field "workflow" must be an object.');
  }

  let currentUrl: string | undefined;
  if (typeof body.currentUrl === 'string' && body.currentUrl.trim()) {
    const validatedUrl = validateCrawlUrl(body.currentUrl.trim(), config.supportedDomains);
    const urlDomain = resolveCanonicalWebsiteDomain(
      validatedUrl.hostname,
      config.supportedDomains,
    );
    if (urlDomain !== domain) {
      throw new HttpError(
        403,
        'URL_DOMAIN_MISMATCH',
        'Field "currentUrl" must belong to the requested domain.',
      );
    }
    currentUrl = `https://${urlDomain}${validatedUrl.path}`;
  }

  const confirmSensitiveActions = body.confirmSensitiveActions === true;
  const originalRequest =
    typeof body.originalRequest === 'string' && body.originalRequest.trim()
      ? body.originalRequest.trim().slice(0, 1000)
      : undefined;
  const detectedIntent =
    body.detectedIntent &&
    typeof body.detectedIntent === 'object' &&
    !Array.isArray(body.detectedIntent)
      ? (body.detectedIntent as InterpretedIntent)
      : undefined;

  const payload = await prepareWorkflowExecution({
    db,
    config,
    workflow: body.workflow as WorkflowPlan,
    domain,
    currentUrl,
    confirmSensitiveActions,
    originalRequest,
    detectedIntent,
  });

  return jsonSuccess(payload, 200, corsHeaders);
}

export async function handleAgentExecutionsList(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const db = requireDb(env);
  const url = new URL(request.url);
  const domain = validateSupportedDomain(
    url.searchParams.get('domain') ?? config.supportedDomains[0],
    config,
  );
  const limitParam = Number.parseInt(url.searchParams.get('limit') ?? '15', 10);
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(50, limitParam) : 15;

  const history = await getWorkflowExecutionHistory({ db, config, domain, limit });
  return jsonSuccess(history, 200, corsHeaders);
}

export async function handleAgentExecuteLog(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const db = requireDb(env);
  const body = await parseJsonBody(request);
  const domain = validateSupportedDomain(body.domain, config);

  if (typeof body.executionId !== 'string' || !body.executionId.trim()) {
    throw new HttpError(
      400,
      'INVALID_EXECUTION_ID',
      'Field "executionId" must be a non-empty string.',
    );
  }

  if (
    typeof body.status !== 'string' ||
    !VALID_EXECUTION_STATUSES.has(body.status as ExecutionStatus)
  ) {
    throw new HttpError(
      400,
      'INVALID_EXECUTION_STATUS',
      'Field "status" must be one of: Pending, Running, Completed, Failed, Needs User Input.',
    );
  }

  const logs = Array.isArray(body.logs) ? (body.logs as ExecutionLogEntry[]) : [];
  const logPayload: AgentExecuteLogRequest = {
    executionId: body.executionId.trim(),
    domain,
    status: body.status as ExecutionStatus,
    summary: typeof body.summary === 'string' ? body.summary.slice(0, 500) : null,
    errorMessage:
      typeof body.errorMessage === 'string' ? body.errorMessage.slice(0, 500) : null,
    logs,
    extractedResults: Array.isArray(body.extractedResults)
      ? body.extractedResults
      : [],
    approvals: Array.isArray(body.approvals)
      ? (body.approvals as UserApprovalRecord[])
      : undefined,
    verificationResults: Array.isArray(body.verificationResults)
      ? (body.verificationResults as VerificationCheckRecord[])
      : undefined,
    recoveryAttempts: Array.isArray(body.recoveryAttempts)
      ? (body.recoveryAttempts as RecoveryAttemptRecord[])
      : undefined,
  };

  const result = await recordWorkflowExecutionLog({
    db,
    config,
    payload: logPayload,
  });

  return jsonSuccess(result, 200, corsHeaders);
}
