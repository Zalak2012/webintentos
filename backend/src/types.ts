export interface WorkerEnv {
  DB?: D1Database;
  AI?: Ai;
  APP_ENV?: string;
  APP_VERSION?: string;
  SUPPORTED_DOMAINS?: string;
  ALLOWED_ORIGINS?: string;
  ALLOW_DEV_EXTENSION_ORIGINS?: string;
  ALLOWED_EXTENSION_IDS?: string;
  CACHE_TTL_SECONDS?: string;
  CRAWL_MAX_SITEMAPS?: string;
  CRAWL_MAX_URLS?: string;
  CRAWL_MAX_METADATA_PAGES?: string;
  CRAWL_TIMEOUT_MS?: string;
  WORKERS_AI_MODEL?: string;
  AI_TIMEOUT_MS?: string;
  AI_MAX_TOKENS?: string;
}

export interface RuntimeConfig {
  appEnv: string;
  appVersion: string;
  supportedDomains: string[];
  allowedOrigins: string[];
  allowDevExtensionOrigins: boolean;
  allowedExtensionIds: string[];
  cacheTtlSeconds: number;
  crawlMaxSitemaps: number;
  crawlMaxUrls: number;
  crawlMaxMetadataPages: number;
  crawlTimeoutMs: number;
  workersAiModel: string;
  aiTimeoutMs: number;
  aiMaxTokens: number;
}

export interface ApiSuccessResponse<T> {
  ok: true;
  data: T;
}

export interface ApiErrorResponse {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface HealthPayload {
  status: 'ok';
  service: 'webintentos-backend';
  version: string;
  environment: string;
  d1Configured: boolean;
  aiConfigured?: boolean;
  timestamp: string;
}

export interface AgentMessageRequest {
  message: string;
  domain: string;
}

export interface AgentMessagePayload {
  status: 'placeholder' | 'active';
  phase: 2 | 5;
  domain: string;
  receivedMessage: string;
  reply: string;
  executed: boolean;
  timestamp: string;
  interpret?: AgentInterpretPayload;
}

export type PageCategory =
  | 'homepage'
  | 'category_listing'
  | 'product_detail'
  | 'search_page'
  | 'pagination_page'
  | 'form_page'
  | 'login_page'
  | 'registration_page'
  | 'data_api_page'
  | 'documentation_page'
  | 'other'
  | 'unknown';

export type MetadataExtractionStatus = 'extracted' | 'partial' | 'failed' | 'pending';

export interface SitemapEntry {
  url: string;
  hostname: string;
  path: string;
  lastModified: string | null;
  sourceSitemap: string;
}

export interface PageMetadataResult {
  url: string;
  title: string | null;
  description: string | null;
  canonicalUrl: string | null;
  h1: string | null;
  httpStatus: number | null;
  metadataStatus: MetadataExtractionStatus;
  metadataError: string | null;
  lastCrawledAt: string;
}

export interface PageClassificationResult {
  pageType: PageCategory;
  confidence: number;
  reason: string;
}

export interface InspectedElementInput {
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

export interface WebsiteRecord {
  id: number;
  domain: string;
  sitemap_url: string;
  last_crawled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PageRecord {
  id: number;
  website_id: number;
  url: string;
  path: string;
  title: string | null;
  description: string | null;
  canonical_url: string | null;
  h1: string | null;
  page_type: PageCategory;
  classification_confidence: number;
  classification_reason: string;
  http_status: number | null;
  metadata_status: MetadataExtractionStatus;
  metadata_error: string | null;
  source_sitemap: string | null;
  last_modified: string | null;
  last_crawled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PageElementRecord {
  id: number;
  page_id: number;
  element_type: string;
  accessible_name: string | null;
  text: string | null;
  selector: string;
  attributes_json: string;
  is_visible: number;
  is_disabled: number;
  inspected_at: string;
}

export interface CrawlJobRecord {
  id: number;
  website_id: number;
  status: 'running' | 'completed' | 'failed';
  started_at: string;
  completed_at: string | null;
  pages_discovered: number;
  pages_processed: number;
  error_message: string | null;
}

export interface CacheMetadataRecord {
  id: number;
  cache_key: string;
  last_fetched_at: string;
  expires_at: string;
  source: string;
  created_at: string;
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
  targetPageCategory: PageCategory | null;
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
  pageType: PageCategory;
}

export interface GroundedElementSummary {
  pageId: number;
  pageUrl: string;
  elementType: string;
  accessibleName: string | null;
  text: string | null;
  selector: string;
  isVisible: boolean;
  isDisabled: boolean;
}

export interface WebsiteCapabilityFlags {
  hasProductListings: boolean;
  hasProductDetails: boolean;
  hasSearchControls: boolean;
  hasFilterControls: boolean;
  hasSortControls: boolean;
  hasForms: boolean;
  hasSortableTables: boolean;
  hasPaginationPages: boolean;
  hasDocumentationPages: boolean;
}

export interface WebsiteContextSummary {
  domain: string;
  discoveryCompleted: boolean;
  lastCrawledAt: string | null;
  totalPages: number;
  categories: Array<{ category: PageCategory; count: number }>;
  relevantPages: GroundedPageSummary[];
  interactiveElements: GroundedElementSummary[];
  capabilities: WebsiteCapabilityFlags;
}

export interface WorkflowStep {
  stepNumber: number;
  action: WorkflowActionType;
  targetUrl?: string | null;
  targetPageType?: PageCategory | null;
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
    pageType: PageCategory | null;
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

export interface AgentInterpretRequest {
  message: string;
  domain: string;
  currentUrl?: string;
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
  checkType: 'navigation' | 'dom_element' | 'input' | 'select' | 'filter' | 'sort' | 'extraction' | 'search';
  verified: boolean;
  details: string;
  timestamp: string;
}

export interface RecoveryAttemptRecord {
  stepNumber: number;
  action: string;
  failureType: 'navigation_failure' | 'missing_element' | 'stale_selector' | 'timeout' | 'verification_failure';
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

export interface AuthorizedExecutionStep {
  stepNumber: number;
  action: WorkflowActionType;
  targetUrl: string | null;
  targetPageType: PageCategory | null;
  selector: string | null;
  description: string;
  parameters: Record<string, string | number | boolean>;
  requiresConfirmation: boolean;
}

export interface DiscoveredPageExecutionRef {
  url: string;
  path: string;
  title: string | null;
  pageType: PageCategory;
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
  discoveredPages?: DiscoveredPageExecutionRef[];
  steps: AuthorizedExecutionStep[];
  validation: WorkflowValidationResult;
  approvals?: UserApprovalRecord[];
  timestamp: string;
}

export interface AgentExecuteLogRequest {
  executionId: string;
  domain: string;
  status: ExecutionStatus;
  summary?: string | null;
  errorMessage?: string | null;
  logs: ExecutionLogEntry[];
  extractedResults?: unknown[];
  approvals?: UserApprovalRecord[];
  verificationResults?: VerificationCheckRecord[];
  recoveryAttempts?: RecoveryAttemptRecord[];
}

export interface WorkflowExecutionRecord {
  id: number;
  execution_id: string;
  workflow_id: string;
  website_id: number | null;
  domain: string;
  status: ExecutionStatus;
  summary: string | null;
  error_message: string | null;
  log_json: string;
  extracted_data_json: string;
  original_request: string | null;
  detected_intent_json: string;
  planned_workflow_json: string;
  approvals_json: string;
  verification_results_json: string;
  recovery_attempts_json: string;
  started_at: string;
  updated_at: string;
  completed_at: string | null;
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
