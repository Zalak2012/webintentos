export type WebsiteStatus = 'supported' | 'coming_soon';

export interface SupportedDomainEntry {
  /** Canonical domain without www prefix (e.g. 'testingurl.dev') */
  domain: string;
  /** Human-readable site label shown in the assistant header */
  displayName: string;
  /** Whether the www.<domain> host variant is also supported */
  includeWww: boolean;
}

export interface WebsiteDetectionResult {
  isSupported: boolean;
  isHttpProtocol: boolean;
  hostname: string;
  displayName: string | null;
  status: WebsiteStatus;
}

export interface ExtensionSettings {
  isPanelOpen: boolean;
  isMinimized: boolean;
}

export interface AgentMessagePayload {
  status: 'placeholder' | 'active';
  phase: number;
  domain: string;
  receivedMessage: string;
  reply: string;
  executed: boolean;
  timestamp: string;
  interpret?: AgentInterpretPayload;
}

export interface BackendHealthPayload {
  status: 'ok';
  service: string;
  version: string;
  environment: string;
  d1Configured?: boolean;
  timestamp: string;
}

export interface InspectedDomElement {
  tag: string;
  elementType: string;
  type?: string | null;
  text?: string | null;
  accessibleName?: string | null;
  selector: string;
  attributes: Record<string, string>;
  isVisible: boolean;
  isDisabled: boolean;
}

export interface DomInspectionReport {
  url: string;
  title: string | null;
  elements: InspectedDomElement[];
  fingerprint: string;
}

export interface DomInspectionResponseData {
  pageId: number;
  url: string;
  domain: string;
  elementsStored: number;
  inspectedAt: string;
}

export interface CategoryCount {
  category: string;
  count: number;
}

export type IntentCategory =
  | 'search_information'
  | 'search_products'
  | 'filter_results'
  | 'sort_results'
  | 'navigate_page'
  | 'extract_information'
  | 'compare_items'
  | 'unsupported';

export type WorkflowActionType =
  | 'navigate'
  | 'input_text'
  | 'click'
  | 'select_option'
  | 'apply_filter'
  | 'sort'
  | 'extract_data'
  | 'compare_data';

export type WorkflowStatus =
  | 'planned'
  | 'validated'
  | 'unsupported'
  | 'clarification_required'
  | 'rejected';

export interface PriceConstraint {
  minPrice?: number | null;
  maxPrice?: number | null;
  currency?: string | null;
}

export interface SortingSpecification {
  field: string;
  order: 'ascending' | 'descending';
}

export interface WorkflowFilterConstraint {
  field: string;
  operator: 'equals' | 'contains' | 'less_than' | 'greater_than' | 'range';
  value: string | number;
}

export interface InterpretedIntent {
  category: IntentCategory;
  searchQuery: string | null;
  entities: string[];
  targetPage: string | null;
  targetPageCategory: string | null;
  priceConstraints: PriceConstraint | null;
  filters: WorkflowFilterConstraint[];
  sorting: SortingSpecification | null;
  requiredInformation: string[];
  expectedOutcome: string;
  missingInformation: string[];
  confidence: number;
}

export interface GroundedPageSummary {
  id: number;
  url: string;
  path: string;
  title: string | null;
  description: string | null;
  h1: string | null;
  pageType: string;
}

export interface WebsiteContextSummary {
  domain: string;
  discoveryCompleted: boolean;
  lastCrawledAt: string | null;
  totalPages: number;
  categories: CategoryCount[];
  relevantPages: GroundedPageSummary[];
  interactiveElements: Array<{
    pageId: number;
    pageUrl: string;
    elementType: string;
    accessibleName: string | null;
    text: string | null;
    selector: string;
    isVisible: boolean;
    isDisabled: boolean;
  }>;
  capabilities: {
    hasProductListings: boolean;
    hasProductDetails: boolean;
    hasSearchControls: boolean;
    hasFilterControls: boolean;
    hasSortControls: boolean;
    hasForms: boolean;
    hasSortableTables: boolean;
    hasPaginationPages?: boolean;
    hasDocumentationPages?: boolean;
  };
}

export interface WorkflowStep {
  stepNumber: number;
  action: WorkflowActionType;
  targetUrl?: string | null;
  targetPageType?: string | null;
  selector?: string | null;
  description: string;
  parameters: Record<string, string | number | boolean>;
}

export interface WorkflowPlan {
  workflowId: string;
  intent: IntentCategory;
  targetWebsite: string;
  targetPage: {
    url: string | null;
    path: string | null;
    pageType: string | null;
    title: string | null;
  };
  entities: string[];
  constraints: {
    price: PriceConstraint | null;
    filters: WorkflowFilterConstraint[];
    sorting: SortingSpecification | null;
  };
  requiredActions: WorkflowStep[];
  expectedOutcome: string;
  status: WorkflowStatus;
  clarificationRequired: string | null;
  readyForExecutionPhase: 5;
  executed: false;
}

export interface WorkflowValidationIssue {
  code: string;
  message: string;
  severity: 'error' | 'warning';
  field?: string;
}

export interface WorkflowValidationResult {
  valid: boolean;
  status: WorkflowStatus;
  reasons: string[];
  issues: WorkflowValidationIssue[];
  groundedPages: string[];
  groundedSelectors: string[];
  safetyChecksPassed: boolean;
}

export interface ClarificationActionRequired {
  type: 'navigate_and_inspect';
  targetUrl: string;
  targetPageTitle?: string | null;
  originalMessage: string;
}

export interface ClarificationPrompt {
  question: string;
  missingFields: string[];
  suggestions?: string[];
  actionRequired?: ClarificationActionRequired;
}

export interface PendingInspectionContext {
  domain: string;
  targetUrl: string;
  originalMessage: string;
  createdAt: string;
}

export interface AgentInterpretPayload {
  success: true;
  model: string;
  intent: InterpretedIntent;
  websiteContext: WebsiteContextSummary;
  workflow: WorkflowPlan;
  validation: WorkflowValidationResult;
  clarification: ClarificationPrompt | null;
  timestamp: string;
}

export type ExecutionStatus =
  | 'Pending'
  | 'Running'
  | 'Completed'
  | 'Failed'
  | 'Needs User Input';

export interface VerificationCheckRecord {
  stepNumber: number;
  action: string;
  checkType:
    | 'navigation'
    | 'dom_element'
    | 'input'
    | 'select'
    | 'filter'
    | 'sort'
    | 'extraction'
    | 'search';
  verified: boolean;
  details: string;
  timestamp: string;
}

export interface RecoveryAttemptRecord {
  stepNumber: number;
  action: string;
  failureType:
    | 'navigation_failure'
    | 'missing_element'
    | 'stale_selector'
    | 'timeout'
    | 'verification_failure';
  strategy: 'retry' | 'reinspect_dom' | 'clarification' | 'abort';
  recovered: boolean;
  details: string;
  timestamp: string;
}

export interface UserApprovalRecord {
  type: 'sensitive_confirmation' | 'navigate_and_inspect' | 'execution_run';
  decision: 'pending' | 'approved' | 'rejected' | 'cancelled';
  reason?: string | null;
  timestamp: string;
}

export interface ExecutionLogEntry {
  stepNumber: number;
  action: string;
  status: ExecutionStatus;
  targetUrl?: string | null;
  selector?: string | null;
  result: string;
  failureReason?: string | null;
  verified?: boolean;
  verificationDetails?: string | null;
  timestamp: string;
}

export interface AuthorizedExecutionStep {
  stepNumber: number;
  action: WorkflowActionType;
  targetUrl: string | null;
  targetPageType: string | null;
  selector: string | null;
  description: string;
  parameters: Record<string, string | number | boolean>;
  requiresConfirmation: boolean;
}

export interface DiscoveredPageRef {
  url: string;
  path: string;
  title: string | null;
  pageType: string;
  source: string;
}

export interface AgentExecutePreparePayload {
  executionId: string;
  workflowId: string;
  domain: string;
  status: ExecutionStatus;
  requiresConfirmation: boolean;
  confirmationPrompt: string | null;
  sensitiveReasons: string[];
  allowedUrls: string[];
  allowedSelectors: string[];
  discoveredPages?: DiscoveredPageRef[];
  steps: AuthorizedExecutionStep[];
  validation: WorkflowValidationResult;
  approvals?: UserApprovalRecord[];
  timestamp: string;
}

export interface ExtractedItemResult {
  kind: 'product' | 'category' | 'pagination' | 'listing' | 'page_info';
  title: string;
  subtitle?: string | null;
  price?: string | null;
  priceNumeric?: number | null;
  rating?: string | null;
  ratingNumeric?: number | null;
  category?: string | null;
  url?: string | null;
  pageType?: string | null;
  source?: string | null;
  verifiedInDom?: boolean;
  unavailableFields?: string[];
}

export interface AgentExecuteLogPayload {
  executionId: string;
  domain: string;
  status: ExecutionStatus;
  summary?: string | null;
  errorMessage?: string | null;
  logs: ExecutionLogEntry[];
  extractedResults?: ExtractedItemResult[];
  approvals?: UserApprovalRecord[];
  verificationResults?: VerificationCheckRecord[];
  recoveryAttempts?: RecoveryAttemptRecord[];
}

export interface ExecutionAuditEntry {
  executionId: string;
  workflowId: string;
  domain: string;
  status: ExecutionStatus;
  originalRequest: string | null;
  detectedIntent: InterpretedIntent | Record<string, unknown> | null;
  plannedWorkflow: WorkflowPlan | Record<string, unknown> | null;
  approvals: UserApprovalRecord[];
  logs: ExecutionLogEntry[];
  verificationResults: VerificationCheckRecord[];
  recoveryAttempts: RecoveryAttemptRecord[];
  extractedResults: ExtractedItemResult[];
  summary: string | null;
  errorMessage: string | null;
  startedAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface WorkflowExecutionState {
  executionId: string;
  workflowId: string;
  domain: string;
  workflow: WorkflowPlan;
  status: ExecutionStatus;
  currentStepIndex: number;
  awaitingNavigationTo: string | null;
  allowedUrls: string[];
  allowedSelectors: string[];
  discoveredPages?: DiscoveredPageRef[];
  steps: AuthorizedExecutionStep[];
  logs: ExecutionLogEntry[];
  extractedResults: ExtractedItemResult[];
  originalRequest?: string | null;
  detectedIntent?: InterpretedIntent | null;
  approvals?: UserApprovalRecord[];
  verificationResults?: VerificationCheckRecord[];
  recoveryAttempts?: RecoveryAttemptRecord[];
  clarificationRequired?: string | null;
  confirmationPrompt: string | null;
  summary: string | null;
  errorMessage: string | null;
  startedAt: string;
  updatedAt: string;
}

export interface WebsiteStatusData {
  domain: string;
  discoveryCompleted: boolean;
  lastCrawledAt: string | null;
  totalPages: number;
  cacheStatus: 'valid' | 'expired' | 'empty';
  cacheExpiresAt: string | null;
  categories: CategoryCount[];
  elementsCount: number;
}

export interface WebsiteDiscoveryData {
  domain: string;
  sitemapUrl: string;
  cacheStatus: 'hit' | 'miss' | 'refreshed';
  cacheExpiresAt: string | null;
  lastCrawledAt: string | null;
  sitemapsProcessed: number;
  pagesDiscovered: number;
  pagesMetadataProcessed: number;
  rejectedUrlsCount: number;
  categories: CategoryCount[];
}

export type ExtensionMessage =
  | { type: 'GET_SETTINGS' }
  | { type: 'UPDATE_SETTINGS'; payload: Partial<ExtensionSettings> }
  | {
    type: 'CHECK_DOMAIN_SUPPORT';
    payload: { hostname: string; protocol?: string };
  }
  | {
    type: 'SEND_AGENT_MESSAGE';
    payload: { message: string; domain: string };
  }
  | {
    type: 'INTERPRET_INTENT';
    payload: { message: string; domain: string; currentUrl?: string };
  }
  | {
    type: 'EXECUTE_WORKFLOW';
    payload: {
      workflow: WorkflowPlan;
      domain: string;
      currentUrl?: string;
      confirmSensitiveActions?: boolean;
      originalRequest?: string;
      detectedIntent?: InterpretedIntent;
    };
  }
  | {
    type: 'REPORT_EXECUTION_LOG';
    payload: AgentExecuteLogPayload;
  }
  | {
    type: 'GET_EXECUTION_HISTORY';
    payload: { domain: string; limit?: number };
  }
  | { type: 'CHECK_BACKEND_HEALTH' }
  | { type: 'GET_WEBSITE_STATUS'; payload: { domain: string } }
  | { type: 'DISCOVER_WEBSITE'; payload: { domain: string } }
  | { type: 'REFRESH_WEBSITE'; payload: { domain: string } }
  | { type: 'INSPECT_WEBSITE_DOM'; payload: DomInspectionReport }
  | { type: 'TOGGLE_PANEL' };

export type ExtensionMessageResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; errorCode?: string };
