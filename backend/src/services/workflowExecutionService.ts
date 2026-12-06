import { resolveCanonicalWebsiteDomain } from '../config/env';
import {
  createWorkflowExecutionRecord,
  getWebsiteByDomain,
  getWorkflowExecutionById,
  listWorkflowExecutions,
  reconcileStaleWorkflowExecutions,
  updateWorkflowExecutionLog,
} from '../db/websiteRepository';
import type {
  AgentExecuteLogRequest,
  AgentExecutePreparePayload,
  AuthorizedExecutionStep,
  ExecutionAuditEntry,
  ExecutionStatus,
  InterpretedIntent,
  RuntimeConfig,
  UserApprovalRecord,
  WorkflowPlan,
} from '../types';
import { HttpError } from '../utils/response';
import { buildWebsiteContextSummary } from './websiteContextService';
import { validateWorkflowPlan } from './workflowValidator';

const SENSITIVE_ACTION_PATTERN =
  /\b(purchase|buy|pay|payment|checkout|order|account|password|profile|delete|remove|submit|subscribe|transfer|billing|login|sign\s*in|register)\b/i;

const SENSITIVE_PATH_PATTERN = /\/(checkout|payment|billing|account|profile|auth\/|login|register|forms\/)/i;

const PHASE_5_SUPPORTED_ACTIONS = new Set([
  'navigate',
  'click',
  'extract_data',
  'compare_data',
  'input_text',
  'select_option',
  'apply_filter',
  'sort',
]);

function detectSensitiveStepReasons(step: WorkflowPlan['requiredActions'][number]): string[] {
  const reasons: string[] = [];
  const textToInspect = [
    step.action,
    step.selector ?? '',
    step.targetUrl ?? '',
    step.description,
    JSON.stringify(step.parameters ?? {}),
  ].join(' ');

  if (SENSITIVE_ACTION_PATTERN.test(textToInspect)) {
    reasons.push(
      `Step ${step.stepNumber} (${step.action}) may perform a sensitive action ("${step.description}").`,
    );
  }

  if (step.targetUrl && SENSITIVE_PATH_PATTERN.test(step.targetUrl)) {
    reasons.push(
      `Step ${step.stepNumber} targets form or account route "${step.targetUrl}".`,
    );
  }

  if (
    step.targetPageType === 'form_page' ||
    step.targetPageType === 'login_page' ||
    step.targetPageType === 'registration_page'
  ) {
    if (step.action !== 'navigate' && step.action !== 'extract_data') {
      reasons.push(
        `Step ${step.stepNumber} interacts with ${step.targetPageType.replace(/_/g, ' ')} controls.`,
      );
    }
  }

  if (step.action === 'input_text' || step.action === 'select_option') {
    const selectorLower = (step.selector ?? '').toLowerCase();
    if (selectorLower.includes('submit') || selectorLower.includes('form')) {
      reasons.push(
        `Step ${step.stepNumber} modifies form inputs (${step.selector}).`,
      );
    }
  }

  return reasons;
}

export async function prepareWorkflowExecution(options: {
  db: D1Database;
  config: RuntimeConfig;
  workflow: WorkflowPlan;
  domain: string;
  currentUrl?: string;
  confirmSensitiveActions?: boolean;
  originalRequest?: string;
  detectedIntent?: InterpretedIntent;
}): Promise<AgentExecutePreparePayload> {
  const canonicalDomain = resolveCanonicalWebsiteDomain(
    options.domain,
    options.config.supportedDomains,
  );

  if (!options.config.supportedDomains.includes(canonicalDomain)) {
    throw new HttpError(
      403,
      'UNSUPPORTED_DOMAIN',
      `Domain "${canonicalDomain}" is not supported for execution.`,
    );
  }

  const contextMessage = [
    options.workflow.expectedOutcome ?? '',
    options.workflow.targetPage?.path ?? '',
    ...options.workflow.entities,
  ]
    .filter(Boolean)
    .join(' ');

  const websiteContext = await buildWebsiteContextSummary({
    db: options.db,
    domain: canonicalDomain,
    message: contextMessage || canonicalDomain,
    currentUrl: options.currentUrl ?? options.workflow.targetPage?.url ?? undefined,
  });

  // Re-validate workflow strictly against current D1 website intelligence server-side.
  const { workflow, validation } = validateWorkflowPlan({
    workflow: {
      ...options.workflow,
      executed: false,
    },
    websiteContext,
    config: options.config,
    clarification: null,
  });

  if (!validation.valid || workflow.status !== 'validated') {
    throw new HttpError(
      422,
      'WORKFLOW_NOT_EXECUTABLE',
      validation.reasons[0] ||
        `Workflow "${workflow.workflowId}" failed Phase 5 execution validation (${workflow.status}).`,
      { validation },
    );
  }

  for (const step of workflow.requiredActions) {
    if (!PHASE_5_SUPPORTED_ACTIONS.has(step.action)) {
      throw new HttpError(
        422,
        'UNSUPPORTED_EXECUTION_ACTION',
        `Action "${step.action}" is not supported for execution.`,
      );
    }
  }

  const sensitiveReasons: string[] = [];
  const steps: AuthorizedExecutionStep[] = workflow.requiredActions.map((step) => {
    const stepReasons = detectSensitiveStepReasons(step);
    sensitiveReasons.push(...stepReasons);
    return {
      stepNumber: step.stepNumber,
      action: step.action,
      targetUrl: step.targetUrl ?? null,
      targetPageType: step.targetPageType ?? null,
      selector: step.selector ?? null,
      description: step.description,
      parameters: step.parameters ?? {},
      requiresConfirmation: stepReasons.length > 0,
    };
  });

  const uniqueReasons = Array.from(new Set(sensitiveReasons));
  const requiresConfirmation =
    uniqueReasons.length > 0 && options.confirmSensitiveActions !== true;

  const status: ExecutionStatus = requiresConfirmation ? 'Needs User Input' : 'Pending';
  const confirmationPrompt = requiresConfirmation
    ? `Explicit confirmation required before running sensitive actions: ${uniqueReasons[0]}`
    : null;

  const allowedUrls = Array.from(
    new Set(
      [
        ...websiteContext.relevantPages.map((p) => p.url),
        ...validation.groundedPages,
      ].filter(Boolean),
    ),
  );

  const allowedSelectors = Array.from(
    new Set(
      [
        ...websiteContext.interactiveElements
          .filter((el) => el.isVisible && !el.isDisabled)
          .map((el) => el.selector),
        ...validation.groundedSelectors,
      ].filter(Boolean),
    ),
  );

  const executionId = `exec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const staleBeforeIso = new Date(nowDate.getTime() - 5 * 60 * 1000).toISOString();
  await reconcileStaleWorkflowExecutions(
    options.db,
    canonicalDomain,
    staleBeforeIso,
    nowIso,
  );
  const website = await getWebsiteByDomain(options.db, canonicalDomain);

  const initialApprovals: UserApprovalRecord[] = [];
  if (requiresConfirmation) {
    initialApprovals.push({
      type: 'sensitive_confirmation',
      decision: 'pending',
      reason: uniqueReasons[0],
      timestamp: nowIso,
    });
  } else if (uniqueReasons.length > 0 && options.confirmSensitiveActions === true) {
    initialApprovals.push({
      type: 'sensitive_confirmation',
      decision: 'approved',
      reason: uniqueReasons[0],
      timestamp: nowIso,
    });
  } else {
    initialApprovals.push({
      type: 'execution_run',
      decision: 'approved',
      reason: 'User initiated validated workflow execution.',
      timestamp: nowIso,
    });
  }

  await createWorkflowExecutionRecord(options.db, {
    executionId,
    workflowId: workflow.workflowId,
    websiteId: website?.id ?? null,
    domain: canonicalDomain,
    status,
    summary: confirmationPrompt ?? 'Execution plan authorized and pending browser run.',
    originalRequest: options.originalRequest ?? null,
    detectedIntentJson: JSON.stringify(options.detectedIntent ?? {}),
    plannedWorkflowJson: JSON.stringify(workflow),
    approvalsJson: JSON.stringify(initialApprovals),
    nowIso,
  });

  const discoveredPages = websiteContext.relevantPages.map((p) => ({
    url: p.url,
    path: p.path,
    title: p.title,
    pageType: p.pageType,
    source: 'D1 Website Intelligence',
  }));

  return {
    executionId,
    workflowId: workflow.workflowId,
    domain: canonicalDomain,
    status,
    requiresConfirmation,
    confirmationPrompt,
    sensitiveReasons: uniqueReasons,
    allowedUrls,
    allowedSelectors,
    discoveredPages,
    steps,
    validation,
    approvals: initialApprovals,
    timestamp: nowIso,
  };
}

export async function recordWorkflowExecutionLog(options: {
  db: D1Database;
  config: RuntimeConfig;
  payload: AgentExecuteLogRequest;
}): Promise<{ executionId: string; status: ExecutionStatus; logCount: number; updatedAt: string }> {
  const canonicalDomain = resolveCanonicalWebsiteDomain(
    options.payload.domain,
    options.config.supportedDomains,
  );

  if (!options.config.supportedDomains.includes(canonicalDomain)) {
    throw new HttpError(
      403,
      'UNSUPPORTED_DOMAIN',
      `Domain "${canonicalDomain}" is not supported.`,
    );
  }

  const existing = await getWorkflowExecutionById(
    options.db,
    options.payload.executionId,
  );
  if (!existing || existing.domain !== canonicalDomain) {
    throw new HttpError(
      404,
      'EXECUTION_NOT_FOUND',
      `Execution record "${options.payload.executionId}" was not found for ${canonicalDomain}.`,
    );
  }

  const nowIso = new Date().toISOString();
  const isTerminal =
    options.payload.status === 'Completed' || options.payload.status === 'Failed';
  const resolvedErrorMessage =
    options.payload.status === 'Completed' ? null : (options.payload.errorMessage ?? null);

  const updated = await updateWorkflowExecutionLog(options.db, {
    executionId: options.payload.executionId,
    domain: canonicalDomain,
    status: options.payload.status,
    summary: options.payload.summary ?? null,
    errorMessage: resolvedErrorMessage,
    logJson: JSON.stringify(options.payload.logs.slice(0, 100)),
    extractedDataJson: JSON.stringify((options.payload.extractedResults ?? []).slice(0, 100)),
    approvalsJson: options.payload.approvals
      ? JSON.stringify(options.payload.approvals.slice(0, 30))
      : null,
    verificationResultsJson: options.payload.verificationResults
      ? JSON.stringify(options.payload.verificationResults.slice(0, 100))
      : null,
    recoveryAttemptsJson: options.payload.recoveryAttempts
      ? JSON.stringify(options.payload.recoveryAttempts.slice(0, 50))
      : null,
    nowIso,
    completedAtIso: isTerminal ? nowIso : null,
  });

  if (!updated) {
    throw new HttpError(
      404,
      'EXECUTION_NOT_FOUND',
      `Failed to update execution log "${options.payload.executionId}".`,
    );
  }

  return {
    executionId: options.payload.executionId,
    status: options.payload.status,
    logCount: options.payload.logs.length,
    updatedAt: nowIso,
  };
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function getWorkflowExecutionHistory(options: {
  db: D1Database;
  config: RuntimeConfig;
  domain: string;
  limit?: number;
}): Promise<{ domain: string; executions: ExecutionAuditEntry[] }> {
  const canonicalDomain = resolveCanonicalWebsiteDomain(
    options.domain,
    options.config.supportedDomains,
  );

  if (!options.config.supportedDomains.includes(canonicalDomain)) {
    throw new HttpError(
      403,
      'UNSUPPORTED_DOMAIN',
      `Domain "${canonicalDomain}" is not supported.`,
    );
  }

  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const staleBeforeIso = new Date(nowDate.getTime() - 5 * 60 * 1000).toISOString();
  await reconcileStaleWorkflowExecutions(
    options.db,
    canonicalDomain,
    staleBeforeIso,
    nowIso,
  );

  const rows = await listWorkflowExecutions(
    options.db,
    canonicalDomain,
    options.limit ?? 20,
  );

  const executions: ExecutionAuditEntry[] = rows.map((row) => ({
    executionId: row.execution_id,
    workflowId: row.workflow_id,
    domain: row.domain,
    status: row.status,
    originalRequest: row.original_request ?? null,
    detectedIntent: safeParseJson(row.detected_intent_json, null),
    plannedWorkflow: safeParseJson(row.planned_workflow_json, null),
    approvals: safeParseJson(row.approvals_json, []),
    logs: safeParseJson(row.log_json, []),
    verificationResults: safeParseJson(row.verification_results_json, []),
    recoveryAttempts: safeParseJson(row.recovery_attempts_json, []),
    extractedResults: safeParseJson(row.extracted_data_json, []),
    summary: row.summary,
    errorMessage: row.error_message,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    // Pending/Running/Needs User Input rows must never expose a completedAt timestamp
    completedAt:
      row.status === 'Completed' || row.status === 'Failed' ? row.completed_at : null,
  }));

  return { domain: canonicalDomain, executions };
}
