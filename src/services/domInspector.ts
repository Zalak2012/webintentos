import { ROOT_HOST_ID } from '../config/constants';
import { detectWebsiteSupport } from '../config/supportedDomains';
import type { DomInspectionReport, InspectedDomElement } from '../types/extension';

const MAX_INSPECTED_ELEMENTS = 120;
const SENSITIVE_FIELD_KEYWORDS =
  /\b(password|passwd|pwd|secret|token|csrf|honeypot|ssn|credit|card|cvv|cvc|pin)\b/i;

const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'select',
  'textarea',
  'form',
  '[role="button"]',
  '[role="search"] input',
  'nav[aria-label*="pagination" i] a',
  'nav[aria-label*="pagination" i] button',
].join(', ');

function collapseWhitespace(raw: string | null | undefined, maxLen = 120): string | null {
  if (!raw) {
    return null;
  }
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return null;
  }
  return cleaned.slice(0, maxLen);
}

function isSensitiveInput(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
    return false;
  }

  const type = (el.getAttribute('type') ?? '').toLowerCase();
  if (type === 'password' || type === 'hidden') {
    return true;
  }

  const descriptor = [
    el.getAttribute('name'),
    el.getAttribute('id'),
    el.getAttribute('autocomplete'),
    el.getAttribute('aria-label'),
    el.getAttribute('placeholder'),
  ]
    .filter(Boolean)
    .join(' ');

  return SENSITIVE_FIELD_KEYWORDS.test(descriptor);
}

function isElementVisible(el: Element): boolean {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
    return false;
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

  if (el instanceof HTMLElement) {
    if (el.style.display === 'none' || el.style.visibility === 'hidden') {
      return false;
    }
  }

  return true;
}

function isElementDisabled(el: Element): boolean {
  if (el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('disabled')) {
    return true;
  }
  if (
    el instanceof HTMLButtonElement ||
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
  ) {
    return el.disabled;
  }
  return false;
}

function isLikelyGeneratedId(id: string): boolean {
  // Avoid randomized/hash IDs (e.g., long hex/uuid suffixes or purely numeric tokens)
  return /[0-9a-f]{8,}/i.test(id) || /^:r[0-9a-z]+:$/i.test(id);
}

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function buildStableSelector(el: Element): string {
  const tag = el.tagName.toLowerCase();

  const dataTestId = el.getAttribute('data-testid');
  if (dataTestId) {
    return `${tag}[data-testid="${escapeAttrValue(dataTestId)}"]`;
  }

  const id = el.getAttribute('id');
  if (id && !isLikelyGeneratedId(id) && /^[a-zA-Z][\w-]*$/.test(id)) {
    return `#${id}`;
  }

  const name = el.getAttribute('name');
  if (name) {
    return `${tag}[name="${escapeAttrValue(name)}"]`;
  }

  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.length <= 60) {
    return `${tag}[aria-label="${escapeAttrValue(ariaLabel)}"]`;
  }

  const type = el.getAttribute('type');
  if (type && (tag === 'button' || tag === 'input')) {
    return `${tag}[type="${escapeAttrValue(type)}"]`;
  }

  if (tag === 'a') {
    const rel = el.getAttribute('rel');
    if (rel) {
      return `a[rel="${escapeAttrValue(rel)}"]`;
    }
    const href = el.getAttribute('href');
    if (href && href.length <= 80 && !href.startsWith('javascript:')) {
      return `a[href="${escapeAttrValue(href)}"]`;
    }
  }

  const parent = el.parentElement;
  if (parent) {
    const siblings = Array.from(parent.children).filter(
      (child) => child.tagName === el.tagName,
    );
    if (siblings.length > 1) {
      const idx = siblings.indexOf(el) + 1;
      const parentTag = parent.tagName.toLowerCase();
      return `${parentTag} > ${tag}:nth-of-type(${idx})`;
    }
    return `${parent.tagName.toLowerCase()} > ${tag}`;
  }

  return tag;
}

function getAccessibleName(el: Element, doc: Document): string | null {
  const ariaLabel = collapseWhitespace(el.getAttribute('aria-label'));
  if (ariaLabel) {
    return ariaLabel;
  }

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const labelEl = doc.getElementById(labelledBy.split(/\s+/)[0]);
    const labelText = collapseWhitespace(labelEl?.textContent);
    if (labelText) {
      return labelText;
    }
  }

  const id = el.getAttribute('id');
  if (id) {
    const explicitLabel = doc.querySelector(`label[for="${escapeAttrValue(id)}"]`);
    const labelText = collapseWhitespace(explicitLabel?.textContent);
    if (labelText) {
      return labelText;
    }
  }

  const wrappingLabel = el.closest('label');
  if (wrappingLabel) {
    const labelText = collapseWhitespace(wrappingLabel.textContent);
    if (labelText) {
      return labelText;
    }
  }

  const titleAttr = collapseWhitespace(el.getAttribute('title'));
  if (titleAttr) {
    return titleAttr;
  }

  const placeholder = collapseWhitespace(el.getAttribute('placeholder'));
  if (placeholder) {
    return placeholder;
  }

  const tag = el.tagName.toLowerCase();
  if (tag === 'button' || tag === 'a' || el.getAttribute('role') === 'button') {
    return collapseWhitespace(el.textContent);
  }

  return null;
}

function classifyElementType(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute('type') ?? '').toLowerCase();
  const role = (el.getAttribute('role') ?? '').toLowerCase();
  const rel = (el.getAttribute('rel') ?? '').toLowerCase();
  const name = (el.getAttribute('name') ?? '').toLowerCase();
  const placeholder = (el.getAttribute('placeholder') ?? '').toLowerCase();

  if (el.closest('nav[aria-label*="pagination" i]') || rel === 'next' || rel === 'prev') {
    return 'pagination';
  }
  if (
    type === 'search' ||
    el.closest('[role="search"]') !== null ||
    (tag === 'input' && (name.includes('search') || placeholder.includes('search')))
  ) {
    return 'search';
  }
  if (role === 'button' || tag === 'button' || (tag === 'input' && ['submit', 'button', 'reset'].includes(type))) {
    return 'button';
  }
  if (tag === 'a') {
    return 'link';
  }
  return tag;
}

function collectSafeAttributes(el: Element, pageOrigin: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const allowedKeys = ['type', 'role', 'name', 'placeholder', 'rel', 'method', 'aria-label'];

  for (const key of allowedKeys) {
    const val = collapseWhitespace(el.getAttribute(key), 120);
    if (val) {
      attrs[key] = val;
    }
  }

  // Only capture safe relative paths for href/action (never query tokens or external secrets)
  const href = el.getAttribute('href');
  if (href && !href.startsWith('javascript:')) {
    try {
      const parsed = new URL(href, pageOrigin);
      if (parsed.origin === pageOrigin) {
        attrs.href = parsed.pathname;
      }
    } catch {
      // Ignore malformed href
    }
  }

  const action = el.getAttribute('action');
  if (action) {
    try {
      const parsed = new URL(action, pageOrigin);
      if (parsed.origin === pageOrigin) {
        attrs.action = parsed.pathname;
      }
    } catch {
      // Ignore malformed action
    }
  }

  return attrs;
}

function computeFingerprint(url: string, elements: readonly InspectedDomElement[]): string {
  const summary = elements
    .map((e) => `${e.elementType}:${e.selector}:${e.isVisible ? 1 : 0}:${e.isDisabled ? 1 : 0}`)
    .join('|');
  // Deterministic lightweight FNV-1a 32-bit hash
  let hash = 2166136261;
  const input = `${url}::${summary}`;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function isInsideExtensionHost(el: Element): boolean {
  return el.id === ROOT_HOST_ID || Boolean(el.closest(`#${ROOT_HOST_ID}`));
}

function collectProductSelectors(
  doc: Document,
  seenSelectors: Set<string>,
  elements: InspectedDomElement[],
): void {
  // 1. Product detail page selectors (e.g. /scraping/ecommerce/product/1)
  const detailName = doc.querySelector('.product-info [data-field="name"], .product-info h1');
  if (detailName && !isInsideExtensionHost(detailName) && isElementVisible(detailName)) {
    const selector = detailName.hasAttribute('data-field')
      ? '[data-field="name"]'
      : '.product-info h1';
    const dedupeKey = `product_name::${selector}`;
    if (!seenSelectors.has(dedupeKey) && elements.length < MAX_INSPECTED_ELEMENTS) {
      seenSelectors.add(dedupeKey);
      elements.push({
        tag: detailName.tagName.toLowerCase(),
        elementType: 'product_name',
        type: null,
        text: collapseWhitespace(detailName.textContent, 100),
        accessibleName: collapseWhitespace(detailName.textContent, 100),
        selector,
        attributes: {},
        isVisible: true,
        isDisabled: false,
      });
    }
  }

  const detailPrice = doc.querySelector(
    '.product-info [data-field="price"], .product-info .product-price',
  );
  if (detailPrice && !isInsideExtensionHost(detailPrice) && isElementVisible(detailPrice)) {
    const selector = detailPrice.hasAttribute('data-field')
      ? '[data-field="price"]'
      : '.product-info .product-price';
    const dedupeKey = `product_price::${selector}`;
    if (!seenSelectors.has(dedupeKey) && elements.length < MAX_INSPECTED_ELEMENTS) {
      seenSelectors.add(dedupeKey);
      elements.push({
        tag: detailPrice.tagName.toLowerCase(),
        elementType: 'product_price',
        type: null,
        text: collapseWhitespace(detailPrice.textContent, 100),
        accessibleName: collapseWhitespace(detailPrice.textContent, 100),
        selector,
        attributes: {},
        isVisible: true,
        isDisabled: false,
      });
    }
  }

  const detailRating = doc.querySelector(
    '.product-info [data-field="rating"], .product-info [aria-label*="star" i]',
  );
  if (detailRating && !isInsideExtensionHost(detailRating) && isElementVisible(detailRating)) {
    const selector = detailRating.hasAttribute('data-field')
      ? '[data-field="rating"]'
      : '.product-info [aria-label*="star" i]';
    const dedupeKey = `product_rating::${selector}`;
    if (!seenSelectors.has(dedupeKey) && elements.length < MAX_INSPECTED_ELEMENTS) {
      seenSelectors.add(dedupeKey);
      const label =
        detailRating.getAttribute('aria-label') ?? collapseWhitespace(detailRating.textContent, 100);
      elements.push({
        tag: detailRating.tagName.toLowerCase(),
        elementType: 'product_rating',
        type: null,
        text: collapseWhitespace(detailRating.textContent, 100),
        accessibleName: collapseWhitespace(label, 100),
        selector,
        attributes: {},
        isVisible: true,
        isDisabled: false,
      });
    }
  }

  // 2. Category / product listing cards (e.g. /scraping/ecommerce/category/laptops)
  const productContainers = Array.from(
    doc.querySelectorAll('[data-product-id], .product-card, [itemtype*="Product" i]'),
  ).filter((el) => el.id !== ROOT_HOST_ID && !el.closest(`#${ROOT_HOST_ID}`) && isElementVisible(el));

  if (productContainers.length === 0) {
    return;
  }

  const firstCard = productContainers[0];
  const cardSelector = firstCard.hasAttribute('data-product-id')
    ? '[data-product-id]'
    : '.product-card';

  const nameChild = firstCard.querySelector(
    'h2, h3, h4, .product-title, [itemprop="name"]',
  );
  if (nameChild && isElementVisible(nameChild)) {
    const nameSelector = nameChild.classList.contains('product-title')
      ? `${cardSelector} .product-title`
      : `${cardSelector} ${nameChild.tagName.toLowerCase()}`;
    const dedupeKey = `product_name::${nameSelector}`;
    if (!seenSelectors.has(dedupeKey) && elements.length < MAX_INSPECTED_ELEMENTS) {
      seenSelectors.add(dedupeKey);
      elements.push({
        tag: nameChild.tagName.toLowerCase(),
        elementType: 'product_name',
        type: null,
        text: collapseWhitespace(nameChild.textContent, 100),
        accessibleName: collapseWhitespace(nameChild.textContent, 100),
        selector: nameSelector,
        attributes: {},
        isVisible: true,
        isDisabled: false,
      });
    }
  }

  const priceMatchEl = Array.from(
    firstCard.querySelectorAll('p, span, [itemprop="price"], .price, .product-price'),
  ).find((candidate) =>
    /(?:\$|USD\s*|€|£)\s*[0-9]/i.test(candidate.textContent ?? ''),
  );
  if (priceMatchEl && isElementVisible(priceMatchEl)) {
    const priceTag = priceMatchEl.tagName.toLowerCase();
    const priceSelector = priceMatchEl.classList.contains('price')
      ? `${cardSelector} .price`
      : priceMatchEl.classList.contains('product-price')
        ? `${cardSelector} .product-price`
        : `${cardSelector} ${priceTag}`;
    const dedupeKey = `product_price::${priceSelector}`;
    if (!seenSelectors.has(dedupeKey) && elements.length < MAX_INSPECTED_ELEMENTS) {
      seenSelectors.add(dedupeKey);
      elements.push({
        tag: priceTag,
        elementType: 'product_price',
        type: null,
        text: collapseWhitespace(priceMatchEl.textContent, 100),
        accessibleName: collapseWhitespace(priceMatchEl.textContent, 100),
        selector: priceSelector,
        attributes: {},
        isVisible: true,
        isDisabled: false,
      });
    }
  }

  const ratingCard = productContainers.find((card) =>
    Boolean(card.querySelector('.stars, [aria-label*="star" i], [data-field="rating"]')),
  );
  const ratingEl = ratingCard?.querySelector(
    '.stars, [aria-label*="star" i], [data-field="rating"]',
  );
  if (ratingEl && isElementVisible(ratingEl)) {
    const ratingSelector = ratingEl.classList.contains('stars')
      ? `${cardSelector} .stars`
      : `${cardSelector} [aria-label*="star" i]`;
    const dedupeKey = `product_rating::${ratingSelector}`;
    if (!seenSelectors.has(dedupeKey) && elements.length < MAX_INSPECTED_ELEMENTS) {
      seenSelectors.add(dedupeKey);
      const label =
        ratingEl.getAttribute('aria-label') ?? collapseWhitespace(ratingEl.textContent, 100);
      elements.push({
        tag: ratingEl.tagName.toLowerCase(),
        elementType: 'product_rating',
        type: null,
        text: collapseWhitespace(ratingEl.textContent, 100),
        accessibleName: collapseWhitespace(label, 100),
        selector: ratingSelector,
        attributes: {},
        isVisible: true,
        isDisabled: false,
      });
    }
  }
}

/**
 * Inspects interactive DOM structure on supported websites only.
 * Never reads input values, passwords, hidden fields, or personal data.
 */
export function inspectSupportedPageDom(
  doc: Document = document,
): DomInspectionReport | null {
  const loc = typeof window !== 'undefined' ? window.location : doc.location;
  if (!loc) {
    return null;
  }

  const detection = detectWebsiteSupport(loc.hostname, loc.protocol);
  if (!detection.isSupported) {
    return null;
  }

  const pageOrigin = `https://${detection.hostname}`;
  const cleanUrl = `${pageOrigin}${loc.pathname || '/'}${loc.search || ''}`;
  const candidates = Array.from(doc.querySelectorAll(INTERACTIVE_SELECTOR));

  const seenSelectors = new Set<string>();
  const elements: InspectedDomElement[] = [];

  collectProductSelectors(doc, seenSelectors, elements);

  for (const el of candidates) {
    if (elements.length >= MAX_INSPECTED_ELEMENTS) {
      break;
    }

    // Never inspect our own Shadow DOM host
    if (el.id === ROOT_HOST_ID || el.closest(`#${ROOT_HOST_ID}`)) {
      continue;
    }

    if (isSensitiveInput(el)) {
      continue;
    }

    const tag = el.tagName.toLowerCase();
    const elementType = classifyElementType(el);
    const selector = buildStableSelector(el);

    const dedupeKey = `${elementType}::${selector}`;
    if (seenSelectors.has(dedupeKey)) {
      continue;
    }
    seenSelectors.add(dedupeKey);

    const accessibleName = getAccessibleName(el, doc);
    const text =
      tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'form'
        ? null
        : collapseWhitespace(el.textContent, 100);

    elements.push({
      tag,
      elementType,
      type: collapseWhitespace(el.getAttribute('type'), 40),
      text,
      accessibleName,
      selector,
      attributes: collectSafeAttributes(el, pageOrigin),
      isVisible: isElementVisible(el),
      isDisabled: isElementDisabled(el),
    });
  }

  return {
    url: cleanUrl,
    title: collapseWhitespace(doc.title, 160),
    elements,
    fingerprint: computeFingerprint(cleanUrl, elements),
  };
}

/**
 * Observes significant structural DOM updates on supported pages with debouncing,
 * ignoring our own extension host and avoiding duplicate observers.
 */
export function observeSupportedDomChanges(
  onSignificantChange: (report: DomInspectionReport) => void,
  doc: Document = document,
  debounceMs = 900,
): () => void {
  const loc = typeof window !== 'undefined' ? window.location : doc.location;
  if (!loc || !detectWebsiteSupport(loc.hostname, loc.protocol).isSupported) {
    return () => {};
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastFingerprint: string | null = inspectSupportedPageDom(doc)?.fingerprint ?? null;

  const isExtensionNode = (node: Node | null): boolean => {
    if (!node || node.nodeType !== 1) {
      return false;
    }
    const el = node as Element;
    return el.id === ROOT_HOST_ID || Boolean(el.closest?.(`#${ROOT_HOST_ID}`));
  };

  const evaluateAndNotify = () => {
    const report = inspectSupportedPageDom(doc);
    if (!report) {
      return;
    }
    if (report.fingerprint === lastFingerprint) {
      return;
    }
    lastFingerprint = report.fingerprint;
    onSignificantChange(report);
  };

  const scheduleCheck = () => {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(evaluateAndNotify, debounceMs);
  };

  const target = doc.body ?? doc.documentElement;
  const observer =
    target && typeof MutationObserver !== 'undefined'
      ? new MutationObserver((mutations) => {
          const relevant = mutations.some((mutation) => {
            if (isExtensionNode(mutation.target)) {
              return false;
            }
            const changedNodes = [
              ...Array.from(mutation.addedNodes),
              ...Array.from(mutation.removedNodes),
            ];
            return changedNodes.some((node) => !isExtensionNode(node));
          });
          if (relevant) {
            scheduleCheck();
          }
        })
      : null;

  observer?.observe(target, { childList: true, subtree: true });
  if (typeof window !== 'undefined') {
    window.addEventListener('popstate', scheduleCheck);
    window.addEventListener('hashchange', scheduleCheck);
  }

  return () => {
    if (timer !== null) {
      clearTimeout(timer);
    }
    observer?.disconnect();
    if (typeof window !== 'undefined') {
      window.removeEventListener('popstate', scheduleCheck);
      window.removeEventListener('hashchange', scheduleCheck);
    }
  };
}
