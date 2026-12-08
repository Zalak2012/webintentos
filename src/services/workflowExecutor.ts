import { ROOT_HOST_ID } from '../config/constants';
import { detectWebsiteSupport } from '../config/supportedDomains';
import type {
  AgentExecuteLogPayload,
  AgentExecutePreparePayload,
  AuthorizedExecutionStep,
  DiscoveredPageRef,
  ExecutionLogEntry,
  ExtensionMessageResponse,
  ExtractedItemResult,
  InterpretedIntent,
  RecoveryAttemptRecord,
  UserApprovalRecord,
  VerificationCheckRecord,
  WorkflowExecutionState,
  WorkflowPlan,
} from '../types/extension';

export interface WorkflowExecutorDependencies {
  doc?: Document;
  currentHref?: string;
  originalRequest?: string;
  detectedIntent?: InterpretedIntent;
  authorizeExecution?: (
    workflow: WorkflowPlan,
    domain: string,
    currentUrl?: string,
    confirmSensitiveActions?: boolean,
    auditContext?: { originalRequest?: string; detectedIntent?: InterpretedIntent },
  ) => Promise<ExtensionMessageResponse<AgentExecutePreparePayload>>;
  reportExecutionLog?: (
    payload: AgentExecuteLogPayload,
  ) => Promise<ExtensionMessageResponse<unknown>>;
  reinspectDom?: () => Promise<string[] | null>;
  persistState?: (state: WorkflowExecutionState) => Promise<void>;
  navigateToUrl?: (url: string) => void;
  isCancelled?: () => boolean;
  stepDelayMs?: number;
  retryDelayMs?: number;
  stepTimeoutMs?: number;
}

const SENSITIVE_ELEMENT_PATTERN =
  /\b(password|passwd|pwd|secret|token|csrf|credit|card|cvv|cvc|pin|purchase|buy|pay|payment|checkout|order|account|delete|login|sign\s*in|register|submit)\b/i;

function isInsideExtensionRoot(el: Element): boolean {
  return el.id === ROOT_HOST_ID || Boolean(el.closest(`#${ROOT_HOST_ID}`));
}

function isLiveVisible(el: Element): boolean {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  if (el instanceof HTMLElement) {
    if (el.style.display === 'none' || el.style.visibility === 'hidden') {
      return false;
    }
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.opacity === '0'
    ) {
      return false;
    }
  }
  return true;
}

function isLiveEnabled(el: Element): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  if (
    el instanceof HTMLButtonElement ||
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
  ) {
    return !el.disabled;
  }
  return true;
}

function normalizePath(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const path = parsed.pathname || '/';
    return path === '/' ? '/' : path.replace(/\/+$/, '');
  } catch {
    const trimmed = rawUrl.trim();
    return trimmed === '/' ? '/' : trimmed.replace(/\/+$/, '');
  }
}

function getElementDescriptor(el: Element, doc: Document): string {
  const parts: string[] = [];
  for (const attr of ['aria-label', 'name', 'id', 'placeholder', 'title', 'type']) {
    const val = el.getAttribute(attr);
    if (val) {
      parts.push(val);
    }
  }
  const id = el.getAttribute('id');
  if (id) {
    const lbl = doc.querySelector(`label[for="${id.replace(/"/g, '\\"')}"]`);
    if (lbl?.textContent) {
      parts.push(lbl.textContent);
    }
  }
  if (el.textContent) {
    parts.push(el.textContent);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function isSensitiveLiveElement(el: Element, doc: Document): boolean {
  const type = (el.getAttribute('type') ?? '').toLowerCase();
  if (type === 'password' || type === 'submit') {
    return true;
  }
  const insideForm = el.closest('form') !== null;
  if (type === 'search' && !insideForm) {
    return false;
  }
  if (el.tagName.toLowerCase() === 'input' || insideForm) {
    return true;
  }
  const descriptor = getElementDescriptor(el, doc);
  return SENSITIVE_ELEMENT_PATTERN.test(descriptor);
}

function appendLog(
  logs: ExecutionLogEntry[],
  entry: Omit<ExecutionLogEntry, 'timestamp'>,
): ExecutionLogEntry[] {
  const updatedEntry: ExecutionLogEntry = {
    ...entry,
    timestamp: new Date().toISOString(),
  };

  // Update the latest matching step entry in place so transitions replace Pending/Running cleanly.
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    if (
      logs[i].stepNumber === entry.stepNumber &&
      logs[i].action === entry.action
    ) {
      const next = [...logs];
      next[i] = updatedEntry;
      return next;
    }
  }

  return [...logs, updatedEntry];
}

function resolveRemainingRunningLogs(
  logs: ExecutionLogEntry[],
  terminalStatus: 'Completed' | 'Failed',
): ExecutionLogEntry[] {
  const now = new Date().toISOString();
  return logs.map((entry) => {
    if (entry.status !== 'Running' && entry.status !== 'Pending') {
      return entry;
    }
    return {
      ...entry,
      status: terminalStatus,
      result:
        terminalStatus === 'Completed'
          ? entry.result.replace(/^Starting /, 'Completed ')
          : entry.result,
      timestamp: now,
    };
  });
}

function resolveGroundedTargetUrl(
  step: AuthorizedExecutionStep,
  workflow: WorkflowPlan,
  allowedUrls: readonly string[],
  domain: string,
): { url?: string; error?: string } {
  const candidate =
    step.targetUrl ?? (step.action === 'navigate' ? workflow.targetPage?.url : null);
  if (!candidate) {
    return {
      error: `Step ${step.stepNumber} (${step.action}) has no grounded target URL.`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate, `https://${domain}`);
  } catch {
    return { error: `Invalid target URL "${candidate}".` };
  }

  const support = detectWebsiteSupport(parsed.hostname, parsed.protocol);
  if (!support.isSupported || !support.isHttpProtocol) {
    return {
      error: `Blocked navigation to unsupported or non-HTTP URL "${candidate}".`,
    };
  }

  const targetPath = normalizePath(parsed.href);
  const allowedPathSet = new Set(allowedUrls.map((u) => normalizePath(u)));
  if (allowedPathSet.size > 0 && !allowedPathSet.has(targetPath)) {
    return {
      error: `Target URL "${parsed.href}" is not grounded in Phase 3 website discovery records.`,
    };
  }

  return { url: parsed.href };
}

function lookupGroundedDomElement(
  doc: Document,
  selector: string | null,
  allowedSelectors: readonly string[],
): { element?: HTMLElement; error?: string } {
  if (!selector || !selector.trim()) {
    return { error: 'Required DOM selector is missing.' };
  }

  if (!allowedSelectors.includes(selector)) {
    return {
      error: `Selector "${selector}" is not present in grounded Phase 3 DOM inspection records.`,
    };
  }

  let matches: Element[];
  try {
    matches = Array.from(doc.querySelectorAll(selector)).filter(
      (el) => !isInsideExtensionRoot(el),
    );
  } catch {
    return { error: `Selector "${selector}" is not a valid DOM selector.` };
  }

  if (matches.length === 0) {
    return {
      error: `Grounded selector "${selector}" was not found in the live page DOM.`,
    };
  }

  const visibleEnabled = matches.filter(
    (el): el is HTMLElement =>
      el instanceof HTMLElement && isLiveVisible(el) && isLiveEnabled(el),
  );

  if (visibleEnabled.length === 0) {
    return {
      error: `Element "${selector}" exists in DOM but is hidden or disabled.`,
    };
  }

  if (visibleEnabled.length > 1) {
    return {
      error: `Selector "${selector}" is ambiguous (matched ${visibleEnabled.length} visible controls).`,
    };
  }

  return { element: visibleEnabled[0] };
}

function isPaginationWorkflow(workflow?: WorkflowPlan): boolean {
  if (!workflow) {
    return false;
  }
  if (workflow.targetPage?.pageType === 'pagination_page') {
    return true;
  }
  const blob = [
    workflow.targetPage?.path ?? '',
    workflow.targetPage?.url ?? '',
    workflow.expectedOutcome ?? '',
    ...workflow.entities,
    ...workflow.requiredActions.map(
      (s) => `${s.targetUrl ?? ''} ${s.targetPageType ?? ''} ${s.description}`,
    ),
  ]
    .join(' ')
    .toLowerCase();

  return (
    blob.includes('pagination') ||
    blob.includes('infinite-scroll') ||
    blob.includes('load-more')
  );
}

function parseRangeValueBounds(
  value: unknown,
): { min: number | null; max: number | null } {
  if (typeof value !== 'string') {
    return { min: null, max: null };
  }
  const match = value.match(/(\d+(?:\.\d+)?)\s*(?:-|to|\.\.)\s*(\d+(?:\.\d+)?)/i);
  if (!match) {
    return { min: null, max: null };
  }
  const first = Number.parseFloat(match[1]);
  const second = Number.parseFloat(match[2]);
  if (!Number.isFinite(first) || !Number.isFinite(second)) {
    return { min: null, max: null };
  }
  return { min: Math.min(first, second), max: Math.max(first, second) };
}

function doesTextMatchSearchQuery(text: string, query: string): boolean {
  const normalizedText = text.toLowerCase();
  const trimmedQuery = query.trim().toLowerCase();
  if (!trimmedQuery) {
    return true;
  }
  if (normalizedText.includes(trimmedQuery)) {
    return true;
  }
  const tokens = trimmedQuery
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) {
    return true;
  }
  return tokens.every((token) => normalizedText.includes(token));
}

function extractLiveSearchResultsFromDom(
  doc: Document,
  baseOrigin: string,
  searchQuery: string | null,
): {
  active: boolean;
  items: ExtractedItemResult[];
  emptyMessage: string | null;
} {
  const resultsEl = doc.querySelector('#site-search-results, .search-results[role="listbox"]');
  if (!resultsEl || isInsideExtensionRoot(resultsEl)) {
    return { active: false, items: [], emptyMessage: null };
  }
  const isVisibleContainer =
    !resultsEl.hasAttribute('hidden') &&
    !(resultsEl instanceof HTMLElement && resultsEl.hidden) &&
    isLiveVisible(resultsEl);

  if (!isVisibleContainer) {
    return { active: false, items: [], emptyMessage: null };
  }

  const emptyEl = resultsEl.querySelector('.search-empty');
  if (emptyEl && isLiveVisible(emptyEl)) {
    return {
      active: true,
      items: [],
      emptyMessage:
        emptyEl.textContent?.replace(/\s+/g, ' ').trim() ||
        (searchQuery ? `No search results matched "${searchQuery}".` : 'No search results found.'),
    };
  }

  const anchors = Array.from(resultsEl.querySelectorAll('a[href]')).filter(
    (el) => !isInsideExtensionRoot(el) && isLiveVisible(el),
  );
  const items: ExtractedItemResult[] = [];
  for (const link of anchors) {
    const href = link.getAttribute('href');
    if (!href || href.trim().toLowerCase().startsWith('javascript:')) {
      continue;
    }
    let resolvedUrl: string;
    try {
      const resolved = new URL(href, baseOrigin);
      if (resolved.origin !== baseOrigin) {
        continue;
      }
      resolvedUrl = resolved.href;
    } catch {
      continue;
    }

    const titleText =
      link.querySelector('.sr-title')?.textContent?.replace(/\s+/g, ' ').trim() ??
      link.textContent?.replace(/\s+/g, ' ').trim() ??
      href;
    const descText =
      link.querySelector('.sr-desc')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

    if (searchQuery) {
      const combined = `${titleText} ${descText ?? ''} ${resolvedUrl}`;
      if (!doesTextMatchSearchQuery(combined, searchQuery)) {
        continue;
      }
    }

    items.push({
      kind: 'listing',
      title: titleText,
      subtitle: descText ?? new URL(resolvedUrl).pathname,
      url: resolvedUrl,
      source: 'Live Search DOM (#site-search-results)',
      verifiedInDom: true,
    });
  }

  return {
    active: true,
    items,
    emptyMessage:
      items.length === 0
        ? `No live search results corresponded to "${searchQuery ?? ''}".`
        : null,
  };
}

function parseNumericPrice(rawPrice: string | null | undefined): number | null {
  if (!rawPrice) {
    return null;
  }
  const match = rawPrice.replace(/,/g, '').match(/([0-9]+(?:\.[0-9]+)?)/);
  if (!match) {
    return null;
  }
  const num = Number.parseFloat(match[1]);
  return Number.isFinite(num) ? num : null;
}

function parseNumericRating(rawRating: string | null | undefined): number | null {
  if (!rawRating) {
    return null;
  }
  const ofFiveMatch = rawRating.match(/([0-9]+(?:\.[0-9]+)?)\s*(?:out\s+of|\/)\s*5/i);
  if (ofFiveMatch) {
    const val = Number.parseFloat(ofFiveMatch[1]);
    return Number.isFinite(val) ? val : null;
  }
  const filledStars = (rawRating.match(/★/g) ?? []).length;
  if (filledStars > 0) {
    return filledStars;
  }
  const numericOnly = rawRating.trim().match(/^([0-5](?:\.[0-9]+)?)$/);
  if (numericOnly) {
    const val = Number.parseFloat(numericOnly[1]);
    return Number.isFinite(val) ? val : null;
  }
  return null;
}

function formatCategoryName(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned || /^ecommerce\s+catalog$/i.test(cleaned) || /^web\s+scraping$/i.test(cleaned)) {
    return null;
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function inferPageCategory(doc: Document, currentNormPath: string): string | null {
  const crumbLinks = Array.from(doc.querySelectorAll('.crumb a'));
  if (crumbLinks.length > 0) {
    const lastCrumb = formatCategoryName(crumbLinks[crumbLinks.length - 1]?.textContent);
    if (lastCrumb) {
      return lastCrumb;
    }
  }
  const catPathMatch = currentNormPath.match(/\/category\/([^/]+)/i);
  if (catPathMatch) {
    return formatCategoryName(decodeURIComponent(catPathMatch[1]));
  }
  const h1 = formatCategoryName(doc.querySelector('main h1, h1')?.textContent);
  if (h1 && /laptops|phones|headphones|cameras/i.test(h1)) {
    return h1;
  }
  return null;
}

function extractRatingFilterThreshold(workflow?: WorkflowPlan): number | null {
  if (!workflow) {
    return null;
  }
  for (const f of workflow.constraints?.filters ?? []) {
    if (f.field.toLowerCase() === 'rating' && typeof f.value === 'number') {
      return f.value;
    }
  }
  return null;
}

function sortProductItems(
  items: ExtractedItemResult[],
  sorting: { field: string; order: 'ascending' | 'descending' } | null | undefined,
): ExtractedItemResult[] {
  if (!sorting) {
    return items;
  }
  const fieldLower = sorting.field.toLowerCase();
  const dir = sorting.order === 'descending' ? -1 : 1;

  const productItems = items.filter((i) => i.kind === 'product');
  const otherItems = items.filter((i) => i.kind !== 'product');

  const sortedProducts = [...productItems].sort((a, b) => {
    const valA =
      fieldLower.includes('rating')
        ? (a.ratingNumeric ?? parseNumericRating(a.rating))
        : (a.priceNumeric ?? parseNumericPrice(a.price));
    const valB =
      fieldLower.includes('rating')
        ? (b.ratingNumeric ?? parseNumericRating(b.rating))
        : (b.priceNumeric ?? parseNumericPrice(b.price));

    if (valA === null && valB === null) {
      return 0;
    }
    if (valA === null) {
      return 1;
    }
    if (valB === null) {
      return -1;
    }
    return (valA - valB) * dir;
  });

  return [...otherItems, ...sortedProducts];
}

function verifyExtractionSelector(
  doc: Document,
  selector: string | null,
  allowedSelectors: readonly string[],
): { matchCount: number; error?: string } {
  if (!selector || !selector.trim()) {
    return { matchCount: 0 };
  }
  if (allowedSelectors.length > 0 && !allowedSelectors.includes(selector)) {
    return {
      matchCount: 0,
      error: `Selector "${selector}" is not present in grounded Phase 3 DOM inspection records.`,
    };
  }
  let matches: Element[];
  try {
    matches = Array.from(doc.querySelectorAll(selector)).filter(
      (el) => !isInsideExtensionRoot(el) && isLiveVisible(el),
    );
  } catch {
    return {
      matchCount: 0,
      error: `Selector "${selector}" is not a valid DOM selector.`,
    };
  }
  if (matches.length === 0) {
    return {
      matchCount: 0,
      error: `Grounded selector "${selector}" matched no visible elements in the live page DOM.`,
    };
  }
  return { matchCount: matches.length };
}

/**
 * Extracts real visible page information, product/listing cards, and pagination links
 * from the active document, cross-verifying any discovered URLs against the live DOM.
 */
export function extractVisiblePageDetails(
  doc: Document,
  baseOrigin: string,
  options: {
    workflow?: WorkflowPlan;
    discoveredPages?: readonly DiscoveredPageRef[];
    currentHref?: string;
    minPrice?: number | null;
    maxPrice?: number | null;
    minRating?: number | null;
    sorting?: { field: string; order: 'ascending' | 'descending' } | null;
  } = {},
): ExtractedItemResult[] {
  const results: ExtractedItemResult[] = [];
  const seen = new Set<string>();

  const addResult = (item: ExtractedItemResult) => {
    const key =
      item.kind === 'product'
        ? `${item.kind}::${item.url ?? ''}::${item.title}::${item.price ?? ''}`
        : `${item.kind}::${item.url ?? item.title}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    results.push(item);
  };

  // Collect all live DOM links & rel=next/prev references for ground-truth DOM verification
  const liveLinkMap = new Map<string, { url: string; label: string }>();
  const allDomAnchors = Array.from(
    doc.querySelectorAll('a[href], link[rel="next"][href], link[rel="prev"][href]'),
  );
  for (const el of allDomAnchors) {
    if (isInsideExtensionRoot(el)) {
      continue;
    }
    if (el.tagName.toLowerCase() === 'a' && !isLiveVisible(el)) {
      continue;
    }
    const href = el.getAttribute('href');
    if (!href || href.trim().toLowerCase().startsWith('javascript:')) {
      continue;
    }
    try {
      const resolved = new URL(href, baseOrigin);
      if (resolved.origin !== baseOrigin) {
        continue;
      }
      const normPath = normalizePath(resolved.href);
      const label =
        el.getAttribute('aria-label')?.trim() ??
        el.textContent?.replace(/\s+/g, ' ').trim() ??
        resolved.pathname;
      if (!liveLinkMap.has(normPath)) {
        liveLinkMap.set(normPath, { url: resolved.href, label });
      }
    } catch {
      // ignore invalid URL
    }
  }

  const discoveredMap = new Map<string, DiscoveredPageRef>();
  for (const page of options.discoveredPages ?? []) {
    discoveredMap.set(normalizePath(page.url), page);
  }

  const paginationFocused = isPaginationWorkflow(options.workflow);

  // 1. Page overview (visible heading + intro text)
  const h1 = doc.querySelector('main h1, h1')?.textContent?.replace(/\s+/g, ' ').trim();
  const intro = doc
    .querySelector('main p.intro, main p')
    ?.textContent?.replace(/\s+/g, ' ')
    .trim();
  const pageTitle = doc.title?.replace(/\s+/g, ' ').trim();
  const resolvedHref =
    options.currentHref ?? (typeof window !== 'undefined' ? window.location.href : baseOrigin);
  const currentNormPath = normalizePath(resolvedHref);
  const currentDiscovered = discoveredMap.get(currentNormPath);
  if (h1 || pageTitle) {
    addResult({
      kind: 'page_info',
      title: h1 || pageTitle,
      subtitle: intro ? intro.slice(0, 180) : pageTitle || null,
      url: baseOrigin + (currentNormPath === '/' ? '' : currentNormPath),
      pageType: currentDiscovered?.pageType ?? options.workflow?.targetPage?.pageType ?? null,
      source: 'Live DOM',
      verifiedInDom: true,
    });
  }

  // 2. Live DOM pagination links (and discovered pagination URLs verified against live DOM)
  const paginationDomElements = Array.from(
    doc.querySelectorAll(
      [
        'nav.pagination a[href]',
        '.pagination a[href]',
        'nav[aria-label*="pagination" i] a[href]',
        'a[rel="next"][href]',
        'a[rel="prev"][href]',
        'link[rel="next"][href]',
        'link[rel="prev"][href]',
        'main a[href*="/pagination"]',
        'main a[href*="infinite-scroll"]',
        'main a[href*="load-more"]',
      ].join(', '),
    ),
  );

  for (const link of paginationDomElements) {
    if (isInsideExtensionRoot(link)) {
      continue;
    }
    if (link.tagName.toLowerCase() === 'a' && !isLiveVisible(link)) {
      continue;
    }
    const href = link.getAttribute('href');
    if (!href || href.trim().toLowerCase().startsWith('javascript:')) {
      continue;
    }
    try {
      const resolved = new URL(href, baseOrigin);
      if (resolved.origin !== baseOrigin) {
        continue;
      }
      const normPath = normalizePath(resolved.href);
      const discovered = discoveredMap.get(normPath);
      const label =
        link.getAttribute('aria-label')?.trim() ??
        link.textContent?.replace(/\s+/g, ' ').trim() ??
        link.getAttribute('rel')?.trim() ??
        discovered?.title ??
        normPath;

      addResult({
        kind: 'pagination',
        title: label,
        subtitle: resolved.pathname + resolved.search,
        url: resolved.href,
        pageType: discovered?.pageType ?? 'pagination_page',
        source: discovered ? 'Live DOM + D1 Discovery' : 'Live DOM',
        verifiedInDom: true,
      });
    } catch {
      // ignore malformed URL
    }
  }

  if (paginationFocused) {
    for (const page of options.discoveredPages ?? []) {
      const lowerPath = page.path.toLowerCase();
      if (
        page.pageType !== 'pagination_page' &&
        !lowerPath.includes('pagination') &&
        !lowerPath.includes('infinite-scroll') &&
        !lowerPath.includes('load-more')
      ) {
        continue;
      }
      const normPath = normalizePath(page.url);
      const liveMatch = liveLinkMap.get(normPath);
      const isCurrentPage = normPath === currentNormPath;
      const inDom = Boolean(liveMatch) || isCurrentPage;
      addResult({
        kind: 'pagination',
        title: page.title || liveMatch?.label || page.path,
        subtitle: page.path,
        url: page.url,
        pageType: page.pageType,
        source: inDom ? 'Live DOM + D1 Discovery' : page.source || 'D1 Discovery',
        verifiedInDom: inDom,
      });
    }
  }

  // 3. Product detail & category listing cards
  const effectiveMinPrice =
    options.minPrice ?? options.workflow?.constraints?.price?.minPrice ?? null;
  const effectiveMaxPrice =
    options.maxPrice ?? options.workflow?.constraints?.price?.maxPrice ?? null;
  const effectiveMinRating =
    options.minRating ?? extractRatingFilterThreshold(options.workflow);
  const pageCategory = inferPageCategory(doc, currentNormPath);

  const matchesProductConstraints = (
    priceNum: number | null,
    ratingNum: number | null,
  ): boolean => {
    if (effectiveMinPrice !== null && (priceNum === null || priceNum < effectiveMinPrice)) {
      return false;
    }
    if (effectiveMaxPrice !== null && (priceNum === null || priceNum > effectiveMaxPrice)) {
      return false;
    }
    if (effectiveMinRating !== null && (ratingNum === null || ratingNum <= effectiveMinRating)) {
      return false;
    }
    return true;
  };

  // 3a. Individual product detail page (.product-info / [data-field="name"])
  const detailContainer = doc.querySelector('.product-info');
  if (detailContainer && !isInsideExtensionRoot(detailContainer) && isLiveVisible(detailContainer)) {
    const detailName = detailContainer
      .querySelector('[data-field="name"], h1')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim();
    const detailPriceEl = detailContainer.querySelector(
      '[data-field="price"], .product-price',
    );
    const detailPriceRaw = detailPriceEl?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const detailPriceAttr = detailPriceEl?.getAttribute('data-value');
    const detailPriceNum =
      parseNumericPrice(detailPriceRaw) ?? parseNumericPrice(detailPriceAttr);

    const detailRatingEl = detailContainer.querySelector(
      '[data-field="rating"], .stars, [aria-label*="star" i]',
    );
    const detailRatingLabel =
      detailRatingEl?.querySelector('[aria-label*="star" i]')?.getAttribute('aria-label') ??
      detailRatingEl?.getAttribute('aria-label') ??
      detailRatingEl?.textContent?.replace(/\s+/g, ' ').trim() ??
      null;
    const detailRatingNum =
      parseNumericRating(detailRatingLabel) ??
      parseNumericRating(detailRatingEl?.getAttribute('data-value'));

    if (detailName && matchesProductConstraints(detailPriceNum, detailRatingNum)) {
      const unavailableFields: string[] = [];
      if (!detailPriceRaw && detailPriceNum === null) {
        unavailableFields.push('price');
      }
      if (!detailRatingLabel && detailRatingNum === null) {
        unavailableFields.push('rating');
      }
      if (!pageCategory) {
        unavailableFields.push('category');
      }
      addResult({
        kind: 'product',
        title: detailName,
        price:
          detailPriceRaw ?? (detailPriceNum !== null ? `$${detailPriceNum.toFixed(2)}` : null),
        priceNumeric: detailPriceNum,
        rating:
          detailRatingNum !== null ? `${detailRatingNum} / 5` : detailRatingLabel,
        ratingNumeric: detailRatingNum,
        category: pageCategory,
        url: baseOrigin + (currentNormPath === '/' ? '' : currentNormPath),
        pageType: 'product_detail',
        source: 'Live DOM',
        verifiedInDom: true,
        unavailableFields,
      });
    }
  }

  // 3b. Product listing cards
  const productCards = Array.from(
    doc.querySelectorAll('a.card[data-product-id], [data-product-id], .product-card'),
  );
  for (const card of productCards) {
    if (isInsideExtensionRoot(card) || !isLiveVisible(card)) {
      continue;
    }
    const titleText =
      card
        .querySelector('h2, h3, h4, .product-title')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() ?? card.textContent?.replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!titleText) {
      continue;
    }
    const fullText = card.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const priceMatch = fullText.match(
      /(?:\$|USD\s*|€|£)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?/i,
    );
    const priceString = priceMatch ? priceMatch[0].trim() : null;
    const numericPrice = parseNumericPrice(priceString);

    const ratingEl = card.querySelector('.stars, [aria-label*="star" i], [data-field="rating"]');
    const rawRatingText =
      ratingEl?.getAttribute('aria-label')?.trim() ??
      ratingEl?.textContent?.replace(/\s+/g, ' ').trim() ??
      null;
    const numericRating =
      parseNumericRating(rawRatingText) ??
      parseNumericRating(ratingEl?.getAttribute('data-value'));
    const displayRating =
      numericRating !== null ? `${numericRating} / 5` : rawRatingText;

    if (!matchesProductConstraints(numericPrice, numericRating)) {
      continue;
    }

    const subtitleCategory = card
      .querySelector('p')
      ?.textContent?.match(/^([a-z]+)\s*·\s*\$/i)?.[1];
    const resolvedCategory = formatCategoryName(subtitleCategory) ?? pageCategory;

    const unavailableFields: string[] = [];
    if (!priceString && numericPrice === null) {
      unavailableFields.push('price');
    }
    if (!displayRating && numericRating === null) {
      unavailableFields.push('rating');
    }
    if (!resolvedCategory) {
      unavailableFields.push('category');
    }

    let itemUrl: string | null = null;
    const href =
      card.tagName.toLowerCase() === 'a'
        ? card.getAttribute('href')
        : card.querySelector('a[href]')?.getAttribute('href');
    if (href && !href.startsWith('javascript:')) {
      try {
        const resolved = new URL(href, baseOrigin);
        if (resolved.origin === baseOrigin) {
          itemUrl = resolved.href;
        }
      } catch {
        itemUrl = null;
      }
    }

    addResult({
      kind: 'product',
      title: titleText,
      price: priceString,
      priceNumeric: numericPrice,
      rating: displayRating,
      ratingNumeric: numericRating,
      category: resolvedCategory,
      url: itemUrl,
      pageType: 'product_detail',
      source: 'Live DOM',
      verifiedInDom: true,
      unavailableFields,
    });
  }

  // 4. Category cards
  const categoryCards = Array.from(
    doc.querySelectorAll('a.category-card[href], [data-category][href]'),
  );
  for (const card of categoryCards) {
    if (isInsideExtensionRoot(card) || !isLiveVisible(card)) {
      continue;
    }
    const heading = card.querySelector('h2, h3, h4')?.textContent?.replace(/\s+/g, ' ').trim();
    const countText = card.querySelector('p')?.textContent?.replace(/\s+/g, ' ').trim();
    const href = card.getAttribute('href');
    let url: string | null = null;
    if (href && !href.startsWith('javascript:')) {
      try {
        const resolved = new URL(href, baseOrigin);
        if (resolved.origin === baseOrigin) {
          url = resolved.href;
        }
      } catch {
        url = null;
      }
    }
    if (heading) {
      addResult({
        kind: 'category',
        title: heading,
        subtitle: countText ?? null,
        url,
        pageType: 'category_listing',
        source: 'Live DOM',
        verifiedInDom: true,
      });
    }
  }

  // 5. General visible card/list/table listings if no structured items matched yet
  if (results.filter((r) => r.kind !== 'page_info').length === 0) {
    const generalItems = Array.from(
      doc.querySelectorAll('main .card, main ul li a[href], main table tbody tr'),
    ).slice(0, 20);

    for (const item of generalItems) {
      if (isInsideExtensionRoot(item) || !isLiveVisible(item)) {
        continue;
      }
      const text = item.textContent?.replace(/\s+/g, ' ').trim();
      if (!text) {
        continue;
      }
      const href =
        item.tagName.toLowerCase() === 'a'
          ? item.getAttribute('href')
          : item.querySelector('a[href]')?.getAttribute('href');
      let url: string | null = null;
      if (href && !href.startsWith('javascript:')) {
        try {
          const resolved = new URL(href, baseOrigin);
          if (resolved.origin === baseOrigin) {
            url = resolved.href;
          }
        } catch {
          url = null;
        }
      }
      const discovered = url ? discoveredMap.get(normalizePath(url)) : undefined;
      addResult({
        kind: 'listing',
        title: text.slice(0, 120),
        subtitle: url ? new URL(url).pathname : null,
        url,
        pageType: discovered?.pageType ?? null,
        source: discovered ? 'Live DOM + D1 Discovery' : 'Live DOM',
        verifiedInDom: true,
      });
    }
  }

  const effectiveSorting = options.sorting ?? options.workflow?.constraints?.sorting ?? null;
  const orderedResults = sortProductItems(results, effectiveSorting);
  return orderedResults.slice(0, 50);
}

function recordVerificationCheck(
  list: VerificationCheckRecord[] | undefined,
  check: Omit<VerificationCheckRecord, 'timestamp'>,
): VerificationCheckRecord[] {
  return [
    ...(list ?? []),
    {
      ...check,
      timestamp: new Date().toISOString(),
    },
  ];
}

function recordRecoveryAttempt(
  list: RecoveryAttemptRecord[] | undefined,
  attempt: Omit<RecoveryAttemptRecord, 'timestamp'>,
): RecoveryAttemptRecord[] {
  return [
    ...(list ?? []),
    {
      ...attempt,
      timestamp: new Date().toISOString(),
    },
  ];
}

function verifyFilteredProductResults(
  products: readonly ExtractedItemResult[],
  bounds: { minPrice: number | null; maxPrice: number | null; minRating: number | null },
): { verified: boolean; details: string } {
  if (products.length === 0) {
    return { verified: false, details: 'Filtered product list is empty.' };
  }
  for (const item of products) {
    if (!item.verifiedInDom) {
      return {
        verified: false,
        details: `Product "${item.title}" is not marked verified in live DOM.`,
      };
    }
    const price = item.priceNumeric ?? parseNumericPrice(item.price);
    const rating = item.ratingNumeric ?? parseNumericRating(item.rating);
    if (bounds.minPrice !== null && (price === null || price < bounds.minPrice)) {
      return {
        verified: false,
        details: `Filtered product "${item.title}" has price ${price ?? 'null'} below minimum ${bounds.minPrice}.`,
      };
    }
    if (bounds.maxPrice !== null && (price === null || price > bounds.maxPrice)) {
      return {
        verified: false,
        details: `Filtered product "${item.title}" has price ${price ?? 'null'} above maximum ${bounds.maxPrice}.`,
      };
    }
    if (bounds.minRating !== null && (rating === null || rating <= bounds.minRating)) {
      return {
        verified: false,
        details: `Filtered product "${item.title}" has rating ${rating ?? 'null'} not above ${bounds.minRating}.`,
      };
    }
  }
  return {
    verified: true,
    details: `Verified all ${products.length} filtered product(s) satisfy active filter constraints.`,
  };
}

function verifySortedProductResults(
  items: readonly ExtractedItemResult[],
  sorting: { field: string; order: 'ascending' | 'descending' },
): { verified: boolean; details: string } {
  const products = items.filter((i) => i.kind === 'product');
  if (products.length === 0) {
    return { verified: false, details: 'No products available to verify sorting.' };
  }
  const fieldLower = sorting.field.toLowerCase();
  const isRating = fieldLower.includes('rating');
  let prevVal: number | null = null;
  let seenMissing = false;

  for (const item of products) {
    const val = isRating
      ? (item.ratingNumeric ?? parseNumericRating(item.rating))
      : (item.priceNumeric ?? parseNumericPrice(item.price));
    if (val === null) {
      seenMissing = true;
      continue;
    }
    if (seenMissing) {
      return {
        verified: false,
        details: `Product with numeric ${sorting.field} appeared after missing ${sorting.field} entries.`,
      };
    }
    if (prevVal !== null) {
      if (sorting.order === 'ascending' && val < prevVal) {
        return {
          verified: false,
          details: `Sort order check failed: ${val} < ${prevVal} in ascending order.`,
        };
      }
      if (sorting.order === 'descending' && val > prevVal) {
        return {
          verified: false,
          details: `Sort order check failed: ${val} > ${prevVal} in descending order.`,
        };
      }
    }
    prevVal = val;
  }

  return {
    verified: true,
    details: `Verified ${products.length} product(s) ordered by ${sorting.field} (${sorting.order}).`,
  };
}

async function resolveDomElementWithRecovery(
  doc: Document,
  step: AuthorizedExecutionStep,
  allowedSelectors: string[],
  recoveryAttempts: RecoveryAttemptRecord[] | undefined,
  deps: WorkflowExecutorDependencies,
): Promise<{
  element?: HTMLElement;
  error?: string;
  failureType: RecoveryAttemptRecord['failureType'];
  allowedSelectors: string[];
  recoveryAttempts: RecoveryAttemptRecord[] | undefined;
}> {
  let nextAllowed = allowedSelectors;
  let nextAttempts = recoveryAttempts;
  let lookup = lookupGroundedDomElement(doc, step.selector, nextAllowed);

  if (lookup.element) {
    return {
      element: lookup.element,
      failureType: 'missing_element',
      allowedSelectors: nextAllowed,
      recoveryAttempts: nextAttempts,
    };
  }

  const isStaleOrMissing =
    Boolean(step.selector) &&
    Boolean(
      lookup.error?.includes('was not found') ||
        lookup.error?.includes('not present in grounded') ||
        lookup.error?.includes('hidden or disabled'),
    );

  if (isStaleOrMissing) {
    const retryWait = deps.retryDelayMs ?? (deps.stepDelayMs === 0 ? 0 : 80);
    if (retryWait > 0) {
      await new Promise((resolve) => setTimeout(resolve, retryWait));
    }
    const retryLookup = lookupGroundedDomElement(doc, step.selector, nextAllowed);
    nextAttempts = recordRecoveryAttempt(nextAttempts, {
      stepNumber: step.stepNumber,
      action: step.action,
      failureType: 'missing_element',
      strategy: 'retry',
      recovered: Boolean(retryLookup.element),
      details: retryLookup.element
        ? `Recovered selector "${step.selector}" after brief retry.`
        : `Retry failed for "${step.selector}": ${retryLookup.error ?? 'not found'}.`,
    });
    if (retryLookup.element) {
      return {
        element: retryLookup.element,
        failureType: 'missing_element',
        allowedSelectors: nextAllowed,
        recoveryAttempts: nextAttempts,
      };
    }
    lookup = retryLookup;

    if (deps.reinspectDom) {
      const timeoutMs = deps.stepTimeoutMs ?? 5000;
      const refreshed = await Promise.race([
        deps.reinspectDom(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
      ]);
      if (Array.isArray(refreshed) && refreshed.length > 0) {
        nextAllowed = Array.from(new Set([...nextAllowed, ...refreshed]));
      }
      const afterReinspect = lookupGroundedDomElement(doc, step.selector, nextAllowed);
      nextAttempts = recordRecoveryAttempt(nextAttempts, {
        stepNumber: step.stepNumber,
        action: step.action,
        failureType: 'stale_selector',
        strategy: 'reinspect_dom',
        recovered: Boolean(afterReinspect.element),
        details: afterReinspect.element
          ? `Re-inspected live DOM and recovered grounded selector "${step.selector}".`
          : `Re-inspected live DOM; selector "${step.selector}" remains unavailable.`,
      });
      if (afterReinspect.element) {
        return {
          element: afterReinspect.element,
          failureType: 'stale_selector',
          allowedSelectors: nextAllowed,
          recoveryAttempts: nextAttempts,
        };
      }
      lookup = afterReinspect;
    }
  }

  return {
    error: lookup.error ?? 'Target element could not be grounded.',
    failureType: lookup.error?.includes('not present in grounded')
      ? 'stale_selector'
      : 'missing_element',
    allowedSelectors: nextAllowed,
    recoveryAttempts: nextAttempts,
  };
}

async function reportExecutionLogSafely(
  state: WorkflowExecutionState,
  deps: WorkflowExecutorDependencies,
): Promise<void> {
  if (!deps.reportExecutionLog) {
    return;
  }
  if (
    state.status === 'Running' ||
    state.status === 'Completed' ||
    state.status === 'Failed' ||
    state.status === 'Needs User Input'
  ) {
    try {
      await deps.reportExecutionLog({
        executionId: state.executionId,
        domain: state.domain,
        status: state.status,
        summary: state.summary,
        errorMessage: state.errorMessage,
        logs: state.logs,
        extractedResults: state.extractedResults,
        approvals: state.approvals,
        verificationResults: state.verificationResults,
        recoveryAttempts: state.recoveryAttempts,
      });
    } catch {
      // Do not crash local UI state if log reporting fails
    }
  }
}

async function reportTerminalLogIfNeeded(
  state: WorkflowExecutionState,
  deps: WorkflowExecutorDependencies,
): Promise<void> {
  if (
    state.status === 'Completed' ||
    state.status === 'Failed' ||
    state.status === 'Needs User Input'
  ) {
    await reportExecutionLogSafely(state, deps);
  }
}

async function runSequentialSteps(
  initialState: WorkflowExecutionState,
  onProgress: (state: WorkflowExecutionState) => void,
  deps: WorkflowExecutorDependencies,
  confirmSensitiveActions = false,
): Promise<WorkflowExecutionState> {
  const doc = deps.doc ?? document;
  const currentHref = deps.currentHref ?? window.location.href;
  const persistState = deps.persistState ?? (async () => {});
  const navigateToUrl =
    deps.navigateToUrl ?? ((url: string) => window.location.assign(url));
  const stepDelayMs = deps.stepDelayMs ?? 120;

  let state: WorkflowExecutionState = {
    ...initialState,
    status: 'Running',
    logs: [...initialState.logs],
    extractedResults: [...initialState.extractedResults],
    updatedAt: new Date().toISOString(),
  };

  let activeSearchQuery: string | null = null;

  try {

  for (let idx = state.currentStepIndex; idx < state.steps.length; idx += 1) {
    if (deps.isCancelled?.()) {
      const cancelTime = new Date().toISOString();
      const updatedApprovals: UserApprovalRecord[] = [
        ...(state.approvals ?? []),
        {
          type: 'execution_run',
          decision: 'cancelled',
          reason: 'Execution cancelled by user.',
          timestamp: cancelTime,
        },
      ];
      state = {
        ...state,
        status: 'Failed',
        awaitingNavigationTo: null,
        errorMessage: 'Execution cancelled by user.',
        summary: 'Execution stopped by user.',
        approvals: updatedApprovals,
        logs: appendLog(state.logs, {
          stepNumber: state.steps[idx].stepNumber,
          action: state.steps[idx].action,
          status: 'Failed',
          result: 'Cancelled',
          failureReason: 'Execution cancelled by user.',
          verified: false,
        }),
        updatedAt: cancelTime,
      };
      onProgress(state);
      await persistState(state);
      await reportTerminalLogIfNeeded(state, deps);
      return state;
    }

    const step = state.steps[idx];

    // Verify arrival if resuming from a prior cross-page navigation
    if (state.awaitingNavigationTo) {
      const expectedUrl = state.awaitingNavigationTo;
      const arrived = normalizePath(currentHref) === normalizePath(expectedUrl);
      state.awaitingNavigationTo = null;

      if (!arrived) {
        const failureReason = `Navigation verification failed: expected ${normalizePath(expectedUrl)}, arrived at ${normalizePath(currentHref)}.`;
        state = {
          ...state,
          status: 'Failed',
          errorMessage: failureReason,
          summary: `Stopped at step ${step.stepNumber}: navigation mismatch.`,
          verificationResults: recordVerificationCheck(state.verificationResults, {
            stepNumber: step.stepNumber,
            action: step.action,
            checkType: 'navigation',
            verified: false,
            details: failureReason,
          }),
          recoveryAttempts: recordRecoveryAttempt(state.recoveryAttempts, {
            stepNumber: step.stepNumber,
            action: step.action,
            failureType: 'navigation_failure',
            strategy: 'abort',
            recovered: false,
            details: failureReason,
          }),
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Failed',
            targetUrl: expectedUrl,
            selector: step.selector,
            result: 'Navigation failed verification',
            failureReason,
            verified: false,
            verificationDetails: failureReason,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }

      const verifyMsg = `Verified arrival on ${normalizePath(expectedUrl)}.`;
      state = {
        ...state,
        currentStepIndex: idx + 1,
        verificationResults: recordVerificationCheck(state.verificationResults, {
          stepNumber: step.stepNumber,
          action: step.action,
          checkType: 'navigation',
          verified: true,
          details: verifyMsg,
        }),
        logs: appendLog(state.logs, {
          stepNumber: step.stepNumber,
          action: step.action,
          status: 'Completed',
          targetUrl: expectedUrl,
          selector: step.selector,
          result: verifyMsg,
          verified: true,
          verificationDetails: verifyMsg,
        }),
        updatedAt: new Date().toISOString(),
      };
      onProgress(state);
      await persistState(state);
      continue;
    }

    // Mark step running
    state = {
      ...state,
      currentStepIndex: idx,
      status: 'Running',
      summary: `Running step ${step.stepNumber} of ${state.steps.length}: ${step.description}`,
      logs: appendLog(state.logs, {
        stepNumber: step.stepNumber,
        action: step.action,
        status: 'Running',
        targetUrl: step.targetUrl,
        selector: step.selector,
        result: `Starting ${step.action}`,
      }),
      updatedAt: new Date().toISOString(),
    };
    onProgress(state);

    if (stepDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, stepDelayMs));
    }

    if (step.action === 'navigate') {
      const resolved = resolveGroundedTargetUrl(
        step,
        state.workflow,
        state.allowedUrls,
        state.domain,
      );
      if (!resolved.url) {
        const reason = resolved.error ?? 'Navigation URL could not be verified.';
        state = {
          ...state,
          status: 'Failed',
          errorMessage: reason,
          summary: `Stopped at step ${step.stepNumber}: ungrounded navigation target.`,
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Failed',
            targetUrl: step.targetUrl,
            result: 'Navigation blocked',
            failureReason: reason,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }

      if (normalizePath(currentHref) === normalizePath(resolved.url)) {
        const verifyNavMsg = `Verified current URL matches ${normalizePath(resolved.url)}.`;
        state = {
          ...state,
          currentStepIndex: idx + 1,
          verificationResults: recordVerificationCheck(state.verificationResults, {
            stepNumber: step.stepNumber,
            action: step.action,
            checkType: 'navigation',
            verified: true,
            details: verifyNavMsg,
          }),
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Completed',
            targetUrl: resolved.url,
            result: verifyNavMsg,
            verified: true,
            verificationDetails: verifyNavMsg,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        continue;
      }

      state = {
        ...state,
        status: 'Running',
        currentStepIndex: idx,
        awaitingNavigationTo: resolved.url,
        logs: appendLog(state.logs, {
          stepNumber: step.stepNumber,
          action: step.action,
          status: 'Running',
          targetUrl: resolved.url,
          result: `Navigating to ${resolved.url}...`,
        }),
        updatedAt: new Date().toISOString(),
      };
      onProgress(state);
      await persistState(state);
      await reportExecutionLogSafely(state, deps);
      navigateToUrl(resolved.url);
      return state;
    }

    if (step.action === 'click') {
      const recoveredLookup = await resolveDomElementWithRecovery(
        doc,
        step,
        state.allowedSelectors,
        state.recoveryAttempts,
        deps,
      );
      state = {
        ...state,
        allowedSelectors: recoveredLookup.allowedSelectors,
        recoveryAttempts: recoveredLookup.recoveryAttempts,
      };
      if (!recoveredLookup.element) {
        const reason = recoveredLookup.error ?? 'Target element could not be grounded.';
        const clarificationPrompt =
          recoveredLookup.recoveryAttempts && recoveredLookup.recoveryAttempts.length > 0
            ? `${reason} Automatic retry and DOM re-inspection did not locate the control; please inspect the page or rephrase your instruction.`
            : null;
        state = {
          ...state,
          status: 'Failed',
          errorMessage: reason,
          clarificationRequired: clarificationPrompt,
          summary: `Stopped at step ${step.stepNumber}: invalid or missing selector.`,
          verificationResults: recordVerificationCheck(state.verificationResults, {
            stepNumber: step.stepNumber,
            action: step.action,
            checkType: 'dom_element',
            verified: false,
            details: reason,
          }),
          recoveryAttempts: recordRecoveryAttempt(state.recoveryAttempts, {
            stepNumber: step.stepNumber,
            action: step.action,
            failureType: recoveredLookup.failureType,
            strategy: 'abort',
            recovered: false,
            details: reason,
          }),
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Failed',
            selector: step.selector,
            result: 'Click aborted',
            failureReason: reason,
            verified: false,
            verificationDetails: reason,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }

      const el = recoveredLookup.element;
      if (!confirmSensitiveActions && isSensitiveLiveElement(el, doc)) {
        const prompt = `Confirmation required before clicking sensitive control "${step.selector}".`;
        state = {
          ...state,
          status: 'Needs User Input',
          confirmationPrompt: prompt,
          summary: 'Waiting for explicit user confirmation.',
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Needs User Input',
            selector: step.selector,
            result: 'Paused for sensitive action confirmation',
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }

      if (el instanceof HTMLAnchorElement && el.getAttribute('href')) {
        const rawHref = el.getAttribute('href')!;
        if (rawHref.trim().toLowerCase().startsWith('javascript:')) {
          const reason = 'Blocked click on unsafe javascript: link.';
          state = {
            ...state,
            status: 'Failed',
            errorMessage: reason,
            summary: 'Stopped due to unsafe link.',
            logs: appendLog(state.logs, {
              stepNumber: step.stepNumber,
              action: step.action,
              status: 'Failed',
              selector: step.selector,
              result: 'Unsafe link blocked',
              failureReason: reason,
            }),
            updatedAt: new Date().toISOString(),
          };
          onProgress(state);
          await persistState(state);
          await reportTerminalLogIfNeeded(state, deps);
          return state;
        }

        const resolvedLink = new URL(rawHref, `https://${state.domain}`);
        const linkSupport = detectWebsiteSupport(
          resolvedLink.hostname,
          resolvedLink.protocol,
        );
        if (!linkSupport.isSupported) {
          const reason = `Blocked external or unsupported link target "${resolvedLink.href}".`;
          state = {
            ...state,
            status: 'Failed',
            errorMessage: reason,
            summary: 'Stopped on unsupported link domain.',
            logs: appendLog(state.logs, {
              stepNumber: step.stepNumber,
              action: step.action,
              status: 'Failed',
              selector: step.selector,
              targetUrl: resolvedLink.href,
              result: 'External link blocked',
              failureReason: reason,
            }),
            updatedAt: new Date().toISOString(),
          };
          onProgress(state);
          await persistState(state);
          await reportTerminalLogIfNeeded(state, deps);
          return state;
        }

        if (normalizePath(currentHref) !== normalizePath(resolvedLink.href)) {
          state = {
            ...state,
            status: 'Running',
            currentStepIndex: idx,
            awaitingNavigationTo: resolvedLink.href,
            logs: appendLog(state.logs, {
              stepNumber: step.stepNumber,
              action: step.action,
              status: 'Running',
              selector: step.selector,
              targetUrl: resolvedLink.href,
              result: `Following verified link ${step.selector} to ${resolvedLink.href}...`,
            }),
            updatedAt: new Date().toISOString(),
          };
          onProgress(state);
          await persistState(state);
          await reportExecutionLogSafely(state, deps);
          el.click();
          return state;
        }
      }

      const beforeHtmlLen = doc.body?.innerHTML.length ?? 0;
      const beforeAriaExpanded = el.getAttribute('aria-expanded');
      el.click();
      const afterHtmlLen = doc.body?.innerHTML.length ?? 0;
      const afterAriaExpanded = el.getAttribute('aria-expanded');
      const verifiedClick =
        beforeAriaExpanded !== afterAriaExpanded ||
        beforeHtmlLen !== afterHtmlLen ||
        doc.activeElement === el;

      state = {
        ...state,
        currentStepIndex: idx + 1,
        logs: appendLog(state.logs, {
          stepNumber: step.stepNumber,
          action: step.action,
          status: 'Completed',
          selector: step.selector,
          result: verifiedClick
            ? `Clicked "${step.selector}" and verified DOM state change.`
            : `Clicked visible enabled control "${step.selector}".`,
        }),
        updatedAt: new Date().toISOString(),
      };
      onProgress(state);
      continue;
    }

    if (step.action === 'extract_data' || step.action === 'compare_data') {
      const explicitQuery =
        typeof step.parameters?.query === 'string' && step.parameters.query.trim()
          ? step.parameters.query.trim()
          : activeSearchQuery;

      const pageOrigin = `https://${state.domain}`;
      const liveSearch = extractLiveSearchResultsFromDom(doc, pageOrigin, explicitQuery);
      if (liveSearch.active || activeSearchQuery !== null) {
        if (liveSearch.items.length === 0) {
          const reason =
            liveSearch.emptyMessage ??
            `Search for "${explicitQuery ?? ''}" returned no matching results in the live DOM.`;
          state = {
            ...state,
            status: 'Failed',
            errorMessage: reason,
            summary: `Stopped at step ${step.stepNumber}: no matching search results found.`,
            verificationResults: recordVerificationCheck(state.verificationResults, {
              stepNumber: step.stepNumber,
              action: step.action,
              checkType: 'search',
              verified: false,
              details: reason,
            }),
            logs: appendLog(state.logs, {
              stepNumber: step.stepNumber,
              action: step.action,
              status: 'Failed',
              selector: step.selector,
              result: 'Search verification failed',
              failureReason: reason,
              verified: false,
              verificationDetails: reason,
            }),
            updatedAt: new Date().toISOString(),
          };
          onProgress(state);
          await persistState(state);
          await reportTerminalLogIfNeeded(state, deps);
          return state;
        }

        const searchOkMsg = `Verified ${liveSearch.items.length} matching search result(s) for "${explicitQuery ?? ''}".`;
        state = {
          ...state,
          currentStepIndex: idx + 1,
          extractedResults: liveSearch.items,
          verificationResults: recordVerificationCheck(state.verificationResults, {
            stepNumber: step.stepNumber,
            action: step.action,
            checkType: 'search',
            verified: true,
            details: searchOkMsg,
          }),
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Completed',
            selector: step.selector,
            result: searchOkMsg,
            verified: true,
            verificationDetails: searchOkMsg,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        continue;
      }

      if (step.selector) {
        let verifiedSelector = verifyExtractionSelector(
          doc,
          step.selector,
          state.allowedSelectors,
        );
        if (verifiedSelector.error && deps.reinspectDom) {
          const refreshed = await deps.reinspectDom();
          const mergedAllowed =
            Array.isArray(refreshed) && refreshed.length > 0
              ? Array.from(new Set([...state.allowedSelectors, ...refreshed]))
              : state.allowedSelectors;
          verifiedSelector = verifyExtractionSelector(doc, step.selector, mergedAllowed);
          state = {
            ...state,
            allowedSelectors: mergedAllowed,
            recoveryAttempts: recordRecoveryAttempt(state.recoveryAttempts, {
              stepNumber: step.stepNumber,
              action: step.action,
              failureType: 'stale_selector',
              strategy: 'reinspect_dom',
              recovered: !verifiedSelector.error,
              details: verifiedSelector.error
                ? `Re-inspected DOM; extraction selector "${step.selector}" still matched nothing.`
                : `Recovered extraction selector "${step.selector}" after live DOM re-inspection.`,
            }),
          };
        }
        if (verifiedSelector.error) {
          const reason = verifiedSelector.error;
          state = {
            ...state,
            status: 'Failed',
            errorMessage: reason,
            clarificationRequired: `${reason} Approve DOM re-inspection or adjust target selector.`,
            summary: `Stopped at step ${step.stepNumber}: extraction selector failed verification.`,
            verificationResults: recordVerificationCheck(state.verificationResults, {
              stepNumber: step.stepNumber,
              action: step.action,
              checkType: 'extraction',
              verified: false,
              details: reason,
            }),
            logs: appendLog(state.logs, {
              stepNumber: step.stepNumber,
              action: step.action,
              status: 'Failed',
              selector: step.selector,
              result: 'Extraction aborted',
              failureReason: reason,
              verified: false,
              verificationDetails: reason,
            }),
            updatedAt: new Date().toISOString(),
          };
          onProgress(state);
          await persistState(state);
          await reportTerminalLogIfNeeded(state, deps);
          return state;
        }
      }

      const rawMinPrice =
        typeof step.parameters?.minPrice === 'number'
          ? step.parameters.minPrice
          : state.workflow.constraints?.price?.minPrice ?? null;
      const rawMaxPrice =
        typeof step.parameters?.maxPrice === 'number'
          ? step.parameters.maxPrice
          : state.workflow.constraints?.price?.maxPrice ?? null;
      const rawMinRating =
        typeof step.parameters?.minRating === 'number'
          ? step.parameters.minRating
          : extractRatingFilterThreshold(state.workflow);

      const items = extractVisiblePageDetails(doc, pageOrigin, {
        workflow: state.workflow,
        discoveredPages: state.discoveredPages,
        currentHref,
        minPrice: rawMinPrice,
        maxPrice: rawMaxPrice,
        minRating: rawMinRating,
        sorting: state.workflow.constraints?.sorting ?? null,
      });

      const hasFilterConstraint =
        rawMinPrice !== null || rawMaxPrice !== null || rawMinRating !== null;
      const pageHasProducts =
        doc.querySelectorAll(
          'a.card[data-product-id], [data-product-id], .product-card, .product-info',
        ).length > 0;
      const matchedProducts = items.filter((item) => item.kind === 'product');

      if (items.length === 0 || (hasFilterConstraint && pageHasProducts && matchedProducts.length === 0)) {
        const reason =
          hasFilterConstraint && pageHasProducts
            ? 'No visible products matched the requested price or rating filter in the live DOM.'
            : 'No visible page information or listing items found in DOM.';
        state = {
          ...state,
          status: 'Failed',
          errorMessage: reason,
          summary: `Stopped at step ${step.stepNumber}: empty DOM extraction.`,
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Failed',
            selector: step.selector,
            result: 'Extraction returned no matching content',
            failureReason: reason,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }

      const resultItems =
        matchedProducts.length > 0 && hasFilterConstraint
          ? items.filter((i) => i.kind === 'page_info' || i.kind === 'product')
          : items;

      const unverifiedItems = resultItems.filter((item) => item.verifiedInDom === false);
      if (unverifiedItems.length > 0 && resultItems.every((i) => i.kind !== 'pagination')) {
        const reason = `Verification failed: ${unverifiedItems.length} extracted item(s) could not be confirmed in live DOM.`;
        state = {
          ...state,
          status: 'Failed',
          errorMessage: reason,
          summary: `Stopped at step ${step.stepNumber}: extracted data verification failed.`,
          verificationResults: recordVerificationCheck(state.verificationResults, {
            stepNumber: step.stepNumber,
            action: step.action,
            checkType: 'extraction',
            verified: false,
            details: reason,
          }),
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Failed',
            selector: step.selector,
            result: 'DOM verification failed',
            failureReason: reason,
            verified: false,
            verificationDetails: reason,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }

      const verifyExtractionMsg = `Verified ${resultItems.length} extracted item(s) against live DOM.`;
      state = {
        ...state,
        currentStepIndex: idx + 1,
        extractedResults: resultItems,
        verificationResults: recordVerificationCheck(state.verificationResults, {
          stepNumber: step.stepNumber,
          action: step.action,
          checkType: 'extraction',
          verified: true,
          details: verifyExtractionMsg,
        }),
        logs: appendLog(state.logs, {
          stepNumber: step.stepNumber,
          action: step.action,
          status: 'Completed',
          selector: step.selector,
          result: `Extracted ${resultItems.length} visible item(s) from the active page.`,
          verified: true,
          verificationDetails: verifyExtractionMsg,
        }),
        updatedAt: new Date().toISOString(),
      };
      onProgress(state);
      continue;
    }

    // Natural-language filtering & sorting on grounded extracted product records (when no <select> control is targeted)
    if ((step.action === 'apply_filter' || step.action === 'sort') && !step.selector) {
      const pageOrigin = `https://${state.domain}`;
      let baseItems =
        state.extractedResults.some((i) => i.kind === 'product')
          ? state.extractedResults
          : extractVisiblePageDetails(doc, pageOrigin, {
              workflow: state.workflow,
              discoveredPages: state.discoveredPages,
              currentHref,
              minPrice: null,
              maxPrice: null,
              minRating: null,
              sorting: null,
            });

      const currentProducts = baseItems.filter((i) => i.kind === 'product');
      if (currentProducts.length === 0) {
        const reason = `Step ${step.stepNumber} (${step.action}) found no verified product elements in the live DOM.`;
        state = {
          ...state,
          status: 'Failed',
          errorMessage: reason,
          summary: `Stopped at step ${step.stepNumber}: no product elements available for ${step.action}.`,
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Failed',
            result: `${step.action} stopped safely`,
            failureReason: reason,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }

      if (step.action === 'apply_filter') {
        const paramField =
          typeof step.parameters?.field === 'string'
            ? step.parameters.field.toLowerCase()
            : '';
        const paramOp =
          typeof step.parameters?.operator === 'string'
            ? step.parameters.operator.toLowerCase()
            : '';
        const paramValue = step.parameters?.value;

        let minPrice =
          typeof step.parameters?.minPrice === 'number'
            ? step.parameters.minPrice
            : typeof step.parameters?.min === 'number'
              ? step.parameters.min
              : state.workflow.constraints?.price?.minPrice ?? null;
        let maxPrice =
          typeof step.parameters?.maxPrice === 'number'
            ? step.parameters.maxPrice
            : typeof step.parameters?.max === 'number'
              ? step.parameters.max
              : state.workflow.constraints?.price?.maxPrice ?? null;
        let minRating = extractRatingFilterThreshold(state.workflow);

        if (paramField === 'price') {
          if (paramOp === 'range' || typeof paramValue === 'string') {
            const parsedRange = parseRangeValueBounds(paramValue);
            minPrice = minPrice ?? parsedRange.min;
            maxPrice = maxPrice ?? parsedRange.max;
          } else if (typeof paramValue === 'number') {
            if (paramOp === 'less_than') {
              maxPrice = maxPrice ?? paramValue;
            } else if (paramOp === 'greater_than') {
              minPrice = minPrice ?? paramValue;
            }
          }
        } else if (paramField === 'rating' && typeof paramValue === 'number') {
          minRating = minRating ?? paramValue;
        }

        const filteredProducts = currentProducts.filter((item) => {
          const p = item.priceNumeric ?? parseNumericPrice(item.price);
          const r = item.ratingNumeric ?? parseNumericRating(item.rating);
          if (minPrice !== null && (p === null || p < minPrice)) {
            return false;
          }
          if (maxPrice !== null && (p === null || p > maxPrice)) {
            return false;
          }
          if (minRating !== null && (r === null || r <= minRating)) {
            return false;
          }
          return true;
        });

        if (filteredProducts.length === 0) {
          const reason =
            minRating !== null
              ? `No verified products had rating above ${minRating} stars.`
              : 'No verified products matched the requested filter criteria.';
          state = {
            ...state,
            status: 'Failed',
            errorMessage: reason,
            summary: `Stopped at step ${step.stepNumber}: 0 products matched filter.`,
            logs: appendLog(state.logs, {
              stepNumber: step.stepNumber,
              action: step.action,
              status: 'Failed',
              result: 'Filter matched 0 products',
              failureReason: reason,
            }),
            updatedAt: new Date().toISOString(),
          };
          onProgress(state);
          await persistState(state);
          await reportTerminalLogIfNeeded(state, deps);
          return state;
        }

        const filterVerification = verifyFilteredProductResults(filteredProducts, {
          minPrice,
          maxPrice,
          minRating,
        });
        if (!filterVerification.verified) {
          state = {
            ...state,
            status: 'Failed',
            errorMessage: filterVerification.details,
            summary: `Stopped at step ${step.stepNumber}: filter verification failed.`,
            verificationResults: recordVerificationCheck(state.verificationResults, {
              stepNumber: step.stepNumber,
              action: step.action,
              checkType: 'filter',
              verified: false,
              details: filterVerification.details,
            }),
            logs: appendLog(state.logs, {
              stepNumber: step.stepNumber,
              action: step.action,
              status: 'Failed',
              result: 'Filter verification failed',
              failureReason: filterVerification.details,
              verified: false,
              verificationDetails: filterVerification.details,
            }),
            updatedAt: new Date().toISOString(),
          };
          onProgress(state);
          await persistState(state);
          await reportTerminalLogIfNeeded(state, deps);
          return state;
        }

        const otherItems = baseItems.filter((i) => i.kind !== 'product');
        const nextItems = [...otherItems, ...filteredProducts];
        state = {
          ...state,
          currentStepIndex: idx + 1,
          extractedResults: nextItems,
          verificationResults: recordVerificationCheck(state.verificationResults, {
            stepNumber: step.stepNumber,
            action: step.action,
            checkType: 'filter',
            verified: true,
            details: filterVerification.details,
          }),
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Completed',
            result: `Filtered to ${filteredProducts.length} matching verified product(s).`,
            verified: true,
            verificationDetails: filterVerification.details,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        continue;
      }

      // step.action === 'sort'
      const sortField =
        typeof step.parameters?.field === 'string' && step.parameters.field.trim()
          ? step.parameters.field.trim()
          : state.workflow.constraints?.sorting?.field ?? 'price';
      const sortOrder: 'ascending' | 'descending' =
        step.parameters?.order === 'descending' || step.parameters?.order === 'ascending'
          ? step.parameters.order
          : state.workflow.constraints?.sorting?.order ?? 'ascending';

      baseItems = sortProductItems(baseItems, { field: sortField, order: sortOrder });
      const sortVerification = verifySortedProductResults(baseItems, {
        field: sortField,
        order: sortOrder,
      });
      if (!sortVerification.verified) {
        state = {
          ...state,
          status: 'Failed',
          errorMessage: sortVerification.details,
          summary: `Stopped at step ${step.stepNumber}: sort order verification failed.`,
          verificationResults: recordVerificationCheck(state.verificationResults, {
            stepNumber: step.stepNumber,
            action: step.action,
            checkType: 'sort',
            verified: false,
            details: sortVerification.details,
          }),
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Failed',
            result: 'Sort verification failed',
            failureReason: sortVerification.details,
            verified: false,
            verificationDetails: sortVerification.details,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }

      state = {
        ...state,
        currentStepIndex: idx + 1,
        extractedResults: baseItems,
        verificationResults: recordVerificationCheck(state.verificationResults, {
          stepNumber: step.stepNumber,
          action: step.action,
          checkType: 'sort',
          verified: true,
          details: sortVerification.details,
        }),
        logs: appendLog(state.logs, {
          stepNumber: step.stepNumber,
          action: step.action,
          status: 'Completed',
          result: `Sorted ${currentProducts.length} verified product(s) by ${sortField} (${sortOrder}).`,
          verified: true,
          verificationDetails: sortVerification.details,
        }),
        updatedAt: new Date().toISOString(),
      };
      onProgress(state);
      continue;
    }

    // Any remaining grounded interactive steps (input_text / select_option / apply_filter / sort)
    const recoveredControlLookup = await resolveDomElementWithRecovery(
      doc,
      step,
      state.allowedSelectors,
      state.recoveryAttempts,
      deps,
    );
    state = {
      ...state,
      allowedSelectors: recoveredControlLookup.allowedSelectors,
      recoveryAttempts: recoveredControlLookup.recoveryAttempts,
    };
    if (!recoveredControlLookup.element) {
      const reason =
        recoveredControlLookup.error ??
        `Step ${step.stepNumber} (${step.action}) requires a grounded DOM selector.`;
      state = {
        ...state,
        status: 'Failed',
        errorMessage: reason,
        clarificationRequired: `${reason} Inspect the current page or adjust your prompt.`,
        summary: `Stopped at step ${step.stepNumber}: missing or invalid control.`,
        verificationResults: recordVerificationCheck(state.verificationResults, {
          stepNumber: step.stepNumber,
          action: step.action,
          checkType: 'dom_element',
          verified: false,
          details: reason,
        }),
        recoveryAttempts: recordRecoveryAttempt(state.recoveryAttempts, {
          stepNumber: step.stepNumber,
          action: step.action,
          failureType: recoveredControlLookup.failureType,
          strategy: 'abort',
          recovered: false,
          details: reason,
        }),
        logs: appendLog(state.logs, {
          stepNumber: step.stepNumber,
          action: step.action,
          status: 'Failed',
          selector: step.selector,
          result: 'Action stopped safely',
          failureReason: reason,
          verified: false,
          verificationDetails: reason,
        }),
        updatedAt: new Date().toISOString(),
      };
      onProgress(state);
      await persistState(state);
      await reportTerminalLogIfNeeded(state, deps);
      return state;
    }
    const lookup = { element: recoveredControlLookup.element };

    if (!confirmSensitiveActions && isSensitiveLiveElement(lookup.element, doc)) {
      const prompt = `Explicit confirmation required before modifying "${step.selector}".`;
      state = {
        ...state,
        status: 'Needs User Input',
        confirmationPrompt: prompt,
        summary: 'Waiting for explicit user confirmation.',
        logs: appendLog(state.logs, {
          stepNumber: step.stepNumber,
          action: step.action,
          status: 'Needs User Input',
          selector: step.selector,
          result: 'Paused before sensitive form/control interaction',
        }),
        updatedAt: new Date().toISOString(),
      };
      onProgress(state);
      await persistState(state);
      await reportTerminalLogIfNeeded(state, deps);
      return state;
    }

    if (
      lookup.element instanceof HTMLInputElement ||
      lookup.element instanceof HTMLTextAreaElement
    ) {
      const textVal = String(
        step.parameters?.text ?? step.parameters?.value ?? step.parameters?.query ?? '',
      );
      if (
        (lookup.element instanceof HTMLInputElement && lookup.element.type === 'search') ||
        (step.selector?.toLowerCase().includes('search') ?? false)
      ) {
        activeSearchQuery = textVal.trim() || null;
      }
      lookup.element.focus();
      lookup.element.value = textVal;
      lookup.element.dispatchEvent(new Event('input', { bubbles: true }));
      lookup.element.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }));
      lookup.element.dispatchEvent(new Event('change', { bubbles: true }));
      if (lookup.element.value !== textVal) {
        const reason = `Verification failed: input "${step.selector}" value did not update.`;
        state = {
          ...state,
          status: 'Failed',
          errorMessage: reason,
          summary: `Stopped at step ${step.stepNumber}: input verification failed.`,
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Failed',
            selector: step.selector,
            result: 'Input verification failed',
            failureReason: reason,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }
      state = {
        ...state,
        currentStepIndex: idx + 1,
        logs: appendLog(state.logs, {
          stepNumber: step.stepNumber,
          action: step.action,
          status: 'Completed',
          selector: step.selector,
          result: `Updated "${step.selector}" and verified value.`,
        }),
        updatedAt: new Date().toISOString(),
      };
      onProgress(state);
      continue;
    }

    if (lookup.element instanceof HTMLSelectElement) {
      const optionVal = String(
        step.parameters?.value ?? step.parameters?.option ?? '',
      ).toLowerCase();
      const match = Array.from(lookup.element.options).find(
        (opt) =>
          opt.value.toLowerCase() === optionVal ||
          opt.textContent?.trim().toLowerCase() === optionVal,
      );
      if (!match || match.disabled) {
        const reason = `Option "${optionVal}" not found or disabled in "${step.selector}".`;
        state = {
          ...state,
          status: 'Failed',
          errorMessage: reason,
          summary: `Stopped at step ${step.stepNumber}: select option missing.`,
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Failed',
            selector: step.selector,
            result: 'Select option failed',
            failureReason: reason,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }
      lookup.element.value = match.value;
      lookup.element.dispatchEvent(new Event('change', { bubbles: true }));
      if (lookup.element.value !== match.value) {
        const reason = `Verification failed: select "${step.selector}" value did not update to "${match.value}".`;
        state = {
          ...state,
          status: 'Failed',
          errorMessage: reason,
          summary: `Stopped at step ${step.stepNumber}: select verification failed.`,
          verificationResults: recordVerificationCheck(state.verificationResults, {
            stepNumber: step.stepNumber,
            action: step.action,
            checkType: 'select',
            verified: false,
            details: reason,
          }),
          logs: appendLog(state.logs, {
            stepNumber: step.stepNumber,
            action: step.action,
            status: 'Failed',
            selector: step.selector,
            result: 'Select verification failed',
            failureReason: reason,
            verified: false,
            verificationDetails: reason,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProgress(state);
        await persistState(state);
        await reportTerminalLogIfNeeded(state, deps);
        return state;
      }
      const selectMsg = `Selected option "${match.textContent?.trim() || match.value}" and verified value.`;
      state = {
        ...state,
        currentStepIndex: idx + 1,
        verificationResults: recordVerificationCheck(state.verificationResults, {
          stepNumber: step.stepNumber,
          action: step.action,
          checkType: 'select',
          verified: true,
          details: selectMsg,
        }),
        logs: appendLog(state.logs, {
          stepNumber: step.stepNumber,
          action: step.action,
          status: 'Completed',
          selector: step.selector,
          result: selectMsg,
          verified: true,
          verificationDetails: selectMsg,
        }),
        updatedAt: new Date().toISOString(),
      };
      onProgress(state);
      continue;
    }
  }

  // If navigation/click steps completed without an explicit extract step, extract visible page results
  if (state.extractedResults.length === 0) {
    const pageOrigin = `https://${state.domain}`;
    const finalExtracted = extractVisiblePageDetails(doc, pageOrigin, {
      workflow: state.workflow,
      discoveredPages: state.discoveredPages,
      currentHref,
    });
    if (finalExtracted.length > 0) {
      state = {
        ...state,
        extractedResults: finalExtracted,
        logs: appendLog(state.logs, {
          stepNumber: state.steps.length + 1,
          action: 'extract_data',
          status: 'Completed',
          result: `Extracted and verified ${finalExtracted.length} visible result(s) from the active page DOM.`,
        }),
      };
    }
  }

  state = {
    ...state,
    status: 'Completed',
    awaitingNavigationTo: null,
    errorMessage: null,
    logs: resolveRemainingRunningLogs(state.logs, 'Completed'),
    summary:
      state.extractedResults.length > 0
        ? `Completed ${state.steps.length} step(s) and extracted ${state.extractedResults.length} verified item(s).`
        : `Completed and verified all ${state.steps.length} workflow step(s).`,
    updatedAt: new Date().toISOString(),
  };
  onProgress(state);
  await persistState(state);
  await reportTerminalLogIfNeeded(state, deps);
  return state;
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : 'Unexpected browser execution error.';
    state = {
      ...state,
      status: 'Failed',
      awaitingNavigationTo: null,
      errorMessage: reason,
      summary: 'Browser execution failed unexpectedly.',
      logs: resolveRemainingRunningLogs(
        appendLog(state.logs, {
          stepNumber: state.steps[state.currentStepIndex]?.stepNumber ?? 0,
          action: state.steps[state.currentStepIndex]?.action ?? 'execution_error',
          status: 'Failed',
          result: 'Execution threw an unexpected error',
          failureReason: reason,
        }),
        'Failed',
      ),
      updatedAt: new Date().toISOString(),
    };
    onProgress(state);
    await persistState(state);
    await reportTerminalLogIfNeeded(state, deps);
    return state;
  }
}

export async function startWorkflowExecution(
  workflow: WorkflowPlan,
  onProgress: (state: WorkflowExecutionState) => void,
  deps: WorkflowExecutorDependencies = {},
  confirmSensitiveActions = false,
): Promise<WorkflowExecutionState> {
  const currentHref = deps.currentHref ?? window.location.href;
  const parsedLoc = new URL(currentHref);
  const support = detectWebsiteSupport(parsedLoc.hostname, parsedLoc.protocol);
  const now = new Date().toISOString();

  if (!support.isSupported || !support.isHttpProtocol) {
    const failedState: WorkflowExecutionState = {
      executionId: `exec_blocked_${Date.now().toString(36)}`,
      workflowId: workflow.workflowId,
      domain: support.hostname,
      workflow,
      status: 'Failed',
      currentStepIndex: 0,
      awaitingNavigationTo: null,
      allowedUrls: [],
      allowedSelectors: [],
      steps: [],
      logs: [
        {
          stepNumber: 0,
          action: 'domain_check',
          status: 'Failed',
          result: 'Execution blocked',
          failureReason: `Domain "${support.hostname}" is not supported for execution.`,
          timestamp: now,
        },
      ],
      extractedResults: [],
      confirmationPrompt: null,
      summary: 'Execution blocked on unsupported domain.',
      errorMessage: `Domain "${support.hostname}" is not supported for execution.`,
      startedAt: now,
      updatedAt: now,
    };
    onProgress(failedState);
    return failedState;
  }

  if (workflow.status !== 'validated') {
    const failedState: WorkflowExecutionState = {
      executionId: `exec_unvalidated_${Date.now().toString(36)}`,
      workflowId: workflow.workflowId,
      domain: support.hostname.replace(/^www\./, ''),
      workflow,
      status: 'Failed',
      currentStepIndex: 0,
      awaitingNavigationTo: null,
      allowedUrls: [],
      allowedSelectors: [],
      steps: [],
      logs: [
        {
          stepNumber: 0,
          action: 'validation_check',
          status: 'Failed',
          result: 'Workflow not validated',
          failureReason: `Workflow status is "${workflow.status}". Only validated workflows can execute.`,
          timestamp: now,
        },
      ],
      extractedResults: [],
      confirmationPrompt: null,
      summary: 'Cannot execute unvalidated workflow.',
      errorMessage: `Workflow status is "${workflow.status}". Only validated workflows can execute.`,
      startedAt: now,
      updatedAt: now,
    };
    onProgress(failedState);
    return failedState;
  }

  if (!deps.authorizeExecution) {
    throw new Error('authorizeExecution dependency is required.');
  }

  const pendingState: WorkflowExecutionState = {
    executionId: `exec_pending_${Date.now().toString(36)}`,
    workflowId: workflow.workflowId,
    domain: support.hostname.replace(/^www\./, ''),
    workflow,
    status: 'Pending',
    currentStepIndex: 0,
    awaitingNavigationTo: null,
    allowedUrls: [],
    allowedSelectors: [],
    steps: [],
    logs: [
      {
        stepNumber: 0,
        action: 'authorize',
        status: 'Pending',
        result: 'Requesting backend execution authorization...',
        timestamp: now,
      },
    ],
    extractedResults: [],
    confirmationPrompt: null,
    summary: 'Authorizing workflow with WebIntentOS backend...',
    errorMessage: null,
    startedAt: now,
    updatedAt: now,
  };
  onProgress(pendingState);

  const authRes = await deps.authorizeExecution(
    workflow,
    support.hostname,
    currentHref,
    confirmSensitiveActions,
    {
      originalRequest: deps.originalRequest,
      detectedIntent: deps.detectedIntent,
    },
  );

  if (!authRes.ok) {
    const failedAuth: WorkflowExecutionState = {
      ...pendingState,
      status: 'Failed',
      summary: 'Backend execution authorization failed.',
      errorMessage: authRes.error,
      originalRequest: deps.originalRequest ?? null,
      detectedIntent: deps.detectedIntent ?? null,
      logs: appendLog(pendingState.logs, {
        stepNumber: 0,
        action: 'authorize',
        status: 'Failed',
        result: 'Authorization rejected',
        failureReason: authRes.error,
      }),
      updatedAt: new Date().toISOString(),
    };
    onProgress(failedAuth);
    return failedAuth;
  }

  const plan = authRes.data;
  const authorizedState: WorkflowExecutionState = {
    executionId: plan.executionId,
    workflowId: plan.workflowId,
    domain: plan.domain,
    workflow,
    status: plan.status,
    currentStepIndex: 0,
    awaitingNavigationTo: null,
    allowedUrls: plan.allowedUrls,
    allowedSelectors: plan.allowedSelectors,
    discoveredPages: plan.discoveredPages ?? [],
    steps: plan.steps,
    logs: appendLog(pendingState.logs, {
      stepNumber: 0,
      action: 'authorize',
      status: plan.requiresConfirmation ? 'Needs User Input' : 'Completed',
      result: plan.requiresConfirmation
        ? 'Sensitive action detected; awaiting user confirmation.'
        : `Authorized ${plan.steps.length} step(s).`,
    }),
    extractedResults: [],
    originalRequest: deps.originalRequest ?? null,
    detectedIntent: deps.detectedIntent ?? null,
    approvals: plan.approvals ?? [],
    verificationResults: [],
    recoveryAttempts: [],
    confirmationPrompt: plan.confirmationPrompt,
    summary: plan.requiresConfirmation
      ? 'Explicit user confirmation required before executing sensitive actions.'
      : 'Execution plan authorized; starting steps...',
    errorMessage: null,
    startedAt: now,
    updatedAt: new Date().toISOString(),
  };

  if (plan.requiresConfirmation || plan.status === 'Needs User Input') {
    onProgress(authorizedState);
    if (deps.persistState) {
      await deps.persistState(authorizedState);
    }
    return authorizedState;
  }

  return runSequentialSteps(
    authorizedState,
    onProgress,
    deps,
    confirmSensitiveActions,
  );
}

export async function resumeWorkflowExecution(
  savedState: WorkflowExecutionState,
  onProgress: (state: WorkflowExecutionState) => void,
  deps: WorkflowExecutorDependencies = {},
  confirmSensitiveActions = false,
): Promise<WorkflowExecutionState> {
  if (savedState.status !== 'Running') {
    onProgress(savedState);
    return savedState;
  }
  return runSequentialSteps(savedState, onProgress, deps, confirmSensitiveActions);
}
