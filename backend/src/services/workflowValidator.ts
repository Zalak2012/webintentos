import { resolveCanonicalWebsiteDomain } from '../config/env';
import type {
  ClarificationPrompt,
  IntentCategory,
  PageCategory,
  RuntimeConfig,
  WebsiteContextSummary,
  WorkflowActionType,
  WorkflowPlan,
  WorkflowStatus,
  WorkflowStep,
  WorkflowValidationIssue,
  WorkflowValidationResult,
} from '../types';

export const SUPPORTED_INTENT_CATEGORIES: ReadonlySet<IntentCategory> = new Set([
  'search_information',
  'search_products',
  'filter_results',
  'sort_results',
  'navigate_page',
  'extract_information',
  'compare_items',
  'unsupported',
]);

export const SUPPORTED_WORKFLOW_ACTIONS: ReadonlySet<WorkflowActionType> = new Set([
  'navigate',
  'input_text',
  'click',
  'select_option',
  'apply_filter',
  'sort',
  'extract_data',
  'compare_data',
]);

export const SUPPORTED_PAGE_CATEGORIES: ReadonlySet<PageCategory> = new Set([
  'homepage',
  'category_listing',
  'product_detail',
  'search_page',
  'pagination_page',
  'form_page',
  'login_page',
  'registration_page',
  'data_api_page',
  'documentation_page',
  'other',
  'unknown',
]);

const UNSAFE_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /<\s*script/i, label: '<script> tag' },
  { pattern: /javascript\s*:/i, label: 'javascript: URI' },
  { pattern: /\beval\s*\(/i, label: 'eval() call' },
  { pattern: /\bnew\s+Function\b/i, label: 'Function constructor' },
  { pattern: /\bFunction\s*\(/i, label: 'Function() call' },
  { pattern: /\bon(?:click|load|error|mouseover|submit|focus)\s*=/i, label: 'inline DOM event handler' },
  { pattern: /\b(?:document\.cookie|document\.write|window\.location|globalThis)\b/i, label: 'unsafe DOM/global access' },
  { pattern: /\b(?:__proto__|constructor\.prototype)\b/i, label: 'prototype pollution token' },
  { pattern: /=>\s*\{/, label: 'JavaScript arrow function' },
  { pattern: /\b(?:fetch|XMLHttpRequest|import)\s*\(/i, label: 'scripted network/import call' },
  { pattern: /\.(?:innerHTML|outerHTML|insertAdjacentHTML)\b/i, label: 'raw HTML injection sink' },
];

export function detectUnsafeExecutableContent(
  value: unknown,
  path = 'workflow',
): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];

  const scan = (node: unknown, currentPath: string, depth: number): void => {
    if (depth > 8 || node === null || node === undefined) {
      return;
    }
    if (typeof node === 'string') {
      for (const rule of UNSAFE_PATTERNS) {
        if (rule.pattern.test(node)) {
          issues.push({
            code: 'UNSAFE_EXECUTABLE_CONTENT',
            message: `Rejected potentially unsafe executable pattern (${rule.label}) in ${currentPath}.`,
            severity: 'error',
            field: currentPath,
          });
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, index) => scan(item, `${currentPath}[${index}]`, depth + 1));
      return;
    }
    if (typeof node === 'object') {
      for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          issues.push({
            code: 'UNSAFE_OBJECT_KEY',
            message: `Rejected reserved property key "${key}" at ${currentPath}.`,
            severity: 'error',
            field: `${currentPath}.${key}`,
          });
          continue;
        }
        scan(child, `${currentPath}.${key}`, depth + 1);
      }
    }
  };

  scan(value, path, 0);
  return issues;
}

function isValidHttpUrlOnDomain(rawUrl: string, canonicalDomain: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === canonicalDomain || host === `www.${canonicalDomain}`;
  } catch {
    return false;
  }
}

function normalizePath(pathOrUrl: string): string {
  const trimmed = pathOrUrl.trim();
  if (trimmed.startsWith('/')) {
    return trimmed === '/' ? '/' : trimmed.replace(/\/+$/, '');
  }
  try {
    const parsed = new URL(trimmed);
    const path = parsed.pathname || '/';
    return path === '/' ? '/' : path.replace(/\/+$/, '');
  } catch {
    return trimmed;
  }
}

function validateStepParameters(
  step: WorkflowStep,
  index: number,
  issues: WorkflowValidationIssue[],
): void {
  const fieldPrefix = `requiredActions[${index}]`;
  const params = step.parameters ?? {};

  switch (step.action) {
    case 'navigate': {
      if (!step.targetUrl && !step.targetPageType) {
        issues.push({
          code: 'MISSING_STEP_PARAMETER',
          message: `Step ${step.stepNumber} (navigate) must specify a discovered targetUrl or targetPageType.`,
          severity: 'error',
          field: fieldPrefix,
        });
      }
      break;
    }
    case 'input_text': {
      const hasText =
        typeof params.value === 'string' ||
        typeof params.text === 'string' ||
        typeof params.query === 'string';
      if (!step.selector || !hasText) {
        issues.push({
          code: 'MISSING_STEP_PARAMETER',
          message: `Step ${step.stepNumber} (input_text) requires a discovered selector and input text.`,
          severity: 'error',
          field: fieldPrefix,
        });
      }
      break;
    }
    case 'click': {
      if (!step.selector) {
        issues.push({
          code: 'MISSING_STEP_PARAMETER',
          message: `Step ${step.stepNumber} (click) requires a discovered selector.`,
          severity: 'error',
          field: fieldPrefix,
        });
      }
      break;
    }
    case 'select_option': {
      if (!step.selector || (params.value === undefined && params.option === undefined)) {
        issues.push({
          code: 'MISSING_STEP_PARAMETER',
          message: `Step ${step.stepNumber} (select_option) requires a discovered selector and option value.`,
          severity: 'error',
          field: fieldPrefix,
        });
      }
      break;
    }
    case 'apply_filter': {
      const hasFieldAndValue = typeof params.field === 'string' && params.value !== undefined;
      const hasRangeBounds =
        typeof params.minPrice === 'number' ||
        typeof params.maxPrice === 'number' ||
        typeof params.min === 'number' ||
        typeof params.max === 'number';
      if (!hasFieldAndValue && !hasRangeBounds) {
        issues.push({
          code: 'MISSING_STEP_PARAMETER',
          message: `Step ${step.stepNumber} (apply_filter) requires filter "field" and "value" or numeric price bounds ("minPrice"/"maxPrice").`,
          severity: 'error',
          field: fieldPrefix,
        });
      }
      break;
    }
    case 'sort': {
      const order = typeof params.order === 'string' ? params.order : '';
      if (typeof params.field !== 'string' || (order !== 'ascending' && order !== 'descending')) {
        issues.push({
          code: 'MISSING_STEP_PARAMETER',
          message: `Step ${step.stepNumber} (sort) requires "field" and "order" ("ascending" or "descending").`,
          severity: 'error',
          field: fieldPrefix,
        });
      }
      break;
    }
    case 'extract_data':
    case 'compare_data': {
      if (!step.description?.trim()) {
        issues.push({
          code: 'MISSING_STEP_PARAMETER',
          message: `Step ${step.stepNumber} (${step.action}) must describe what data to process.`,
          severity: 'error',
          field: fieldPrefix,
        });
      }
      break;
    }
  }
}

export interface ValidateWorkflowInput {
  workflow: unknown;
  websiteContext: WebsiteContextSummary;
  config: RuntimeConfig;
  clarification: ClarificationPrompt | null;
  missingInformation?: string[];
  additionalDiscoveredUrls?: readonly string[];
}

export function validateWorkflowPlan(
  input: ValidateWorkflowInput,
): { workflow: WorkflowPlan; validation: WorkflowValidationResult } {
  const issues: WorkflowValidationIssue[] = [];
  const groundedPages = new Set<string>();
  const groundedSelectors = new Set<string>();

  const safetyIssues = detectUnsafeExecutableContent(input.workflow);
  issues.push(...safetyIssues);
  const safetyChecksPassed = safetyIssues.length === 0;

  if (!input.workflow || typeof input.workflow !== 'object' || Array.isArray(input.workflow)) {
    const fallbackWorkflow: WorkflowPlan = {
      workflowId: 'wf_invalid',
      intent: 'unsupported',
      targetWebsite: input.websiteContext.domain,
      targetPage: { url: null, path: null, pageType: null, title: null },
      entities: [],
      constraints: { price: null, filters: [], sorting: null },
      requiredActions: [],
      expectedOutcome: 'Invalid workflow payload rejected.',
      status: 'rejected',
      clarificationRequired: null,
      readyForExecutionPhase: 5,
      executed: false,
    };

    return {
      workflow: fallbackWorkflow,
      validation: {
        valid: false,
        status: 'rejected',
        reasons: ['Workflow must be a JSON object.'],
        issues: [
          ...issues,
          {
            code: 'INVALID_WORKFLOW_SCHEMA',
            message: 'Workflow must be a JSON object.',
            severity: 'error',
          },
        ],
        groundedPages: [],
        groundedSelectors: [],
        safetyChecksPassed,
      },
    };
  }

  const candidate = input.workflow as WorkflowPlan;

  if (!candidate.workflowId || typeof candidate.workflowId !== 'string') {
    issues.push({
      code: 'MISSING_WORKFLOW_ID',
      message: 'Workflow must include a valid workflowId.',
      severity: 'error',
      field: 'workflowId',
    });
  }

  if (!SUPPORTED_INTENT_CATEGORIES.has(candidate.intent)) {
    issues.push({
      code: 'UNSUPPORTED_INTENT',
      message: `Intent "${String(candidate.intent)}" is not a supported intent category.`,
      severity: 'error',
      field: 'intent',
    });
  }

  const targetWebsite =
    typeof candidate.targetWebsite === 'string'
      ? resolveCanonicalWebsiteDomain(candidate.targetWebsite, input.config.supportedDomains)
      : '';

  if (
    !targetWebsite ||
    !input.config.supportedDomains.includes(targetWebsite) ||
    targetWebsite !== input.websiteContext.domain
  ) {
    issues.push({
      code: 'UNSUPPORTED_DOMAIN',
      message: `Target website "${String(candidate.targetWebsite)}" is not permitted or does not match context domain "${input.websiteContext.domain}".`,
      severity: 'error',
      field: 'targetWebsite',
    });
  }

  if (candidate.executed !== false) {
    issues.push({
      code: 'EXECUTION_NOT_ALLOWED',
      message: 'Phase 4 workflows must never execute actions (executed must be false).',
      severity: 'error',
      field: 'executed',
    });
  }

  // Build lookup sets from actual D1 website intelligence
  const discoveredUrlSet = new Set<string>();
  const discoveredPathSet = new Set<string>();
  for (const page of input.websiteContext.relevantPages) {
    discoveredUrlSet.add(page.url);
    discoveredPathSet.add(normalizePath(page.path));
  }
  for (const extraUrl of input.additionalDiscoveredUrls ?? []) {
    discoveredUrlSet.add(extraUrl);
    discoveredPathSet.add(normalizePath(extraUrl));
  }

  const discoveredSelectorSet = new Set<string>(
    input.websiteContext.interactiveElements
      .filter((el) => !el.isDisabled)
      .map((el) => el.selector),
  );

  // Target page grounding check
  const targetUrl = candidate.targetPage?.url ?? null;
  const targetPath = candidate.targetPage?.path ?? null;
  const targetPageType = candidate.targetPage?.pageType ?? null;

  if (targetPageType !== null && !SUPPORTED_PAGE_CATEGORIES.has(targetPageType)) {
    issues.push({
      code: 'INVALID_PAGE_CATEGORY',
      message: `Target pageType "${String(targetPageType)}" is not a recognized page category.`,
      severity: 'error',
      field: 'targetPage.pageType',
    });
  }

  if (targetUrl) {
    if (!isValidHttpUrlOnDomain(targetUrl, input.websiteContext.domain)) {
      issues.push({
        code: 'INVALID_TARGET_URL',
        message: `Target URL "${targetUrl}" is outside supported domain "${input.websiteContext.domain}".`,
        severity: 'error',
        field: 'targetPage.url',
      });
    } else if (
      discoveredUrlSet.has(targetUrl) ||
      discoveredPathSet.has(normalizePath(targetUrl))
    ) {
      groundedPages.add(targetUrl);
    } else {
      issues.push({
        code: 'UNGROUNDED_TARGET_PAGE',
        message: `Target page "${targetUrl}" was not discovered in D1 website intelligence.`,
        severity: 'error',
        field: 'targetPage.url',
      });
    }
  } else if (targetPath) {
    const normalized = normalizePath(targetPath);
    if (discoveredPathSet.has(normalized)) {
      groundedPages.add(normalized);
    } else {
      issues.push({
        code: 'UNGROUNDED_TARGET_PAGE',
        message: `Target path "${targetPath}" was not discovered in D1 website intelligence.`,
        severity: 'error',
        field: 'targetPage.path',
      });
    }
  }

  // Validate action array and step-by-step grounding
  const steps = Array.isArray(candidate.requiredActions) ? candidate.requiredActions : [];
  if (!Array.isArray(candidate.requiredActions)) {
    issues.push({
      code: 'INVALID_STEPS_ARRAY',
      message: 'Workflow requiredActions must be an array.',
      severity: 'error',
      field: 'requiredActions',
    });
  }

  const hasGroundedProductExtraction =
    (input.websiteContext.capabilities.hasProductListings ||
      input.websiteContext.capabilities.hasProductDetails) &&
    (steps.some((s) => s.action === 'extract_data' || s.action === 'compare_data') ||
      input.websiteContext.interactiveElements.some(
        (el) =>
          el.elementType === 'product_name' ||
          el.elementType === 'product_price' ||
          el.elementType === 'product_rating',
      ));

  steps.forEach((step, idx) => {
    if (!step || typeof step !== 'object') {
      issues.push({
        code: 'INVALID_STEP',
        message: `Step at index ${idx} must be an object.`,
        severity: 'error',
        field: `requiredActions[${idx}]`,
      });
      return;
    }

    if (!SUPPORTED_WORKFLOW_ACTIONS.has(step.action)) {
      issues.push({
        code: 'UNKNOWN_ACTION',
        message: `Unknown or unsupported workflow action "${String(step.action)}" at step ${idx + 1}.`,
        severity: 'error',
        field: `requiredActions[${idx}].action`,
      });
      return;
    }

    if (typeof step.stepNumber !== 'number' || step.stepNumber !== idx + 1) {
      issues.push({
        code: 'INVALID_STEP_SEQUENCE',
        message: `Workflow steps must be sequentially numbered (expected ${idx + 1}, got ${String(step.stepNumber)}).`,
        severity: 'error',
        field: `requiredActions[${idx}].stepNumber`,
      });
    }

    validateStepParameters(step, idx, issues);

    if (step.targetUrl) {
      if (!isValidHttpUrlOnDomain(step.targetUrl, input.websiteContext.domain)) {
        issues.push({
          code: 'INVALID_STEP_URL',
          message: `Step ${step.stepNumber} targetUrl "${step.targetUrl}" is outside "${input.websiteContext.domain}".`,
          severity: 'error',
          field: `requiredActions[${idx}].targetUrl`,
        });
      } else if (
        discoveredUrlSet.has(step.targetUrl) ||
        discoveredPathSet.has(normalizePath(step.targetUrl))
      ) {
        groundedPages.add(step.targetUrl);
      } else {
        issues.push({
          code: 'UNGROUNDED_STEP_PAGE',
          message: `Step ${step.stepNumber} references undiscovered page "${step.targetUrl}".`,
          severity: 'error',
          field: `requiredActions[${idx}].targetUrl`,
        });
      }
    }

    if (step.selector) {
      if (discoveredSelectorSet.has(step.selector)) {
        groundedSelectors.add(step.selector);
      } else {
        issues.push({
          code: 'UNKNOWN_SELECTOR',
          message: `Step ${step.stepNumber} references selector "${step.selector}" which was not observed in Phase 3 DOM inspection records.`,
          severity: 'error',
          field: `requiredActions[${idx}].selector`,
        });
      }
    }

    if (
      step.action === 'apply_filter' &&
      !step.selector &&
      !input.websiteContext.capabilities.hasFilterControls &&
      !hasGroundedProductExtraction
    ) {
      issues.push({
        code: 'UNSUPPORTED_CAPABILITY',
        message:
          'Cannot validate filter step because no filter controls were discovered in inspected DOM records.',
        severity: 'error',
        field: `requiredActions[${idx}].action`,
      });
    }

    if (
      step.action === 'sort' &&
      !step.selector &&
      !input.websiteContext.capabilities.hasSortControls &&
      !hasGroundedProductExtraction
    ) {
      issues.push({
        code: 'UNSUPPORTED_CAPABILITY',
        message:
          'Cannot validate sort step because no sorting controls or sortable tables were discovered.',
        severity: 'error',
        field: `requiredActions[${idx}].action`,
      });
    }
  });

  // Website intelligence availability & capability checks
  const hasClarification = Boolean(
    input.clarification ||
      candidate.clarificationRequired ||
      (input.missingInformation && input.missingInformation.length > 0),
  );

  if (!input.websiteContext.discoveryCompleted) {
    issues.push({
      code: 'WEBSITE_INTELLIGENCE_EMPTY',
      message: `No discovered pages exist in D1 for ${input.websiteContext.domain}. Run Website Discovery before planning workflows.`,
      severity: 'error',
    });
  }

  if (
    (candidate.intent === 'search_products' || candidate.intent === 'compare_items') &&
    !input.websiteContext.capabilities.hasProductListings &&
    !input.websiteContext.capabilities.hasProductDetails
  ) {
    issues.push({
      code: 'UNSUPPORTED_WEBSITE_CAPABILITY',
      message: `${input.websiteContext.domain} has no discovered product listing or product detail pages for "${candidate.intent}".`,
      severity: 'error',
    });
  }

  // Determine final strict status
  const errorIssues = issues.filter((i) => i.severity === 'error');
  let finalStatus: WorkflowStatus;

  const hasSafetyOrSchemaOrSecurityError = errorIssues.some((i) =>
    [
      'UNSAFE_EXECUTABLE_CONTENT',
      'UNSAFE_OBJECT_KEY',
      'INVALID_WORKFLOW_SCHEMA',
      'UNKNOWN_ACTION',
      'UNKNOWN_SELECTOR',
      'UNSUPPORTED_DOMAIN',
      'EXECUTION_NOT_ALLOWED',
      'INVALID_TARGET_URL',
      'INVALID_STEP_URL',
      'INVALID_STEP_SEQUENCE',
      'MISSING_STEP_PARAMETER',
    ].includes(i.code),
  );

  const hasUnsupportedCapabilityOrMissingPage = errorIssues.some((i) =>
    [
      'WEBSITE_INTELLIGENCE_EMPTY',
      'UNSUPPORTED_WEBSITE_CAPABILITY',
      'UNSUPPORTED_CAPABILITY',
      'UNSUPPORTED_INTENT',
      'UNGROUNDED_TARGET_PAGE',
      'UNGROUNDED_STEP_PAGE',
    ].includes(i.code),
  );

  if (!safetyChecksPassed || hasSafetyOrSchemaOrSecurityError) {
    finalStatus = 'rejected';
  } else if (hasClarification) {
    finalStatus = 'clarification_required';
  } else if (
    candidate.intent === 'unsupported' ||
    hasUnsupportedCapabilityOrMissingPage
  ) {
    finalStatus = 'unsupported';
  } else if (steps.length === 0) {
    issues.push({
      code: 'EMPTY_WORKFLOW_STEPS',
      message: 'Validated workflow must contain at least one grounded step.',
      severity: 'error',
      field: 'requiredActions',
    });
    finalStatus = 'rejected';
  } else if (errorIssues.length === 0) {
    finalStatus = 'validated';
  } else {
    finalStatus = 'rejected';
  }

  const normalizedWorkflow: WorkflowPlan = {
    workflowId: candidate.workflowId || `wf_${Date.now().toString(36)}`,
    intent: SUPPORTED_INTENT_CATEGORIES.has(candidate.intent)
      ? candidate.intent
      : 'unsupported',
    targetWebsite: targetWebsite || input.websiteContext.domain,
    targetPage: {
      url: candidate.targetPage?.url ?? null,
      path: candidate.targetPage?.path ?? null,
      pageType:
        candidate.targetPage?.pageType &&
        SUPPORTED_PAGE_CATEGORIES.has(candidate.targetPage.pageType)
          ? candidate.targetPage.pageType
          : null,
      title: candidate.targetPage?.title ?? null,
    },
    entities: Array.isArray(candidate.entities)
      ? candidate.entities.filter((e): e is string => typeof e === 'string').slice(0, 15)
      : [],
    constraints: {
      price: candidate.constraints?.price ?? null,
      filters: Array.isArray(candidate.constraints?.filters)
        ? candidate.constraints.filters
        : [],
      sorting: candidate.constraints?.sorting ?? null,
    },
    requiredActions: steps,
    expectedOutcome:
      typeof candidate.expectedOutcome === 'string' && candidate.expectedOutcome.trim()
        ? candidate.expectedOutcome.trim()
        : 'Workflow planned (execution occurs in Phase 5).',
    status: finalStatus,
    clarificationRequired:
      input.clarification?.question ?? candidate.clarificationRequired ?? null,
    readyForExecutionPhase: 5,
    executed: false,
  };

  return {
    workflow: normalizedWorkflow,
    validation: {
      valid: finalStatus === 'validated',
      status: finalStatus,
      reasons: issues.map((i) => i.message),
      issues,
      groundedPages: Array.from(groundedPages),
      groundedSelectors: Array.from(groundedSelectors),
      safetyChecksPassed,
    },
  };
}
