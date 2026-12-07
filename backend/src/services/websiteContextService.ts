import {
  getAllWebsitePagesCompact,
  getPageCategoryCounts,
  getWebsiteByDomain,
  getWebsiteInteractiveElements,
} from '../db/websiteRepository';
import type {
  GroundedElementSummary,
  GroundedPageSummary,
  PageRecord,
  WebsiteCapabilityFlags,
  WebsiteContextSummary,
} from '../types';

const MAX_CONTEXT_PAGES = 28;
const MAX_CONTEXT_ELEMENTS = 45;
const MAX_D1_ELEMENT_POOL = 150;

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'to',
  'of',
  'for',
  'in',
  'on',
  'at',
  'by',
  'with',
  'this',
  'website',
  'page',
  'find',
  'show',
  'me',
  'please',
  'get',
  'all',
  'available',
  'under',
  'over',
  'from',
]);

function tokenizeQuery(message: string): string[] {
  const rawTokens = message
    .toLowerCase()
    .replace(/[^a-z0-9\s/-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const expanded: string[] = [];
  for (const token of rawTokens) {
    expanded.push(token);
    if (token === 'categories') {
      expanded.push('category');
    } else if (token.endsWith('s') && token.length > 3) {
      expanded.push(token.slice(0, -1));
    }
  }

  return Array.from(new Set(expanded)).slice(0, 16);
}

function scorePageRelevance(
  page: PageRecord,
  tokens: readonly string[],
  currentUrl?: string,
): number {
  let score = 0;

  if (currentUrl && page.url === currentUrl) {
    score += 100;
  }

  const haystack = [
    page.path,
    page.title ?? '',
    page.description ?? '',
    page.h1 ?? '',
    page.page_type,
  ]
    .join(' ')
    .toLowerCase();

  const pathLower = page.path.toLowerCase();
  const pathSegments = pathLower.split('/').filter(Boolean);
  const titleLower = (page.title ?? '').toLowerCase();
  const h1Lower = (page.h1 ?? '').toLowerCase();

  for (const token of tokens) {
    if (pathSegments.includes(token)) {
      // Exact segment match (e.g. /category/laptops for "laptops") outranks parent /ecommerce
      score += 40;
    } else if (pathLower.includes(token)) {
      score += 15;
    } else if (titleLower.includes(token) || h1Lower.includes(token)) {
      score += 18;
    } else if (haystack.includes(token)) {
      score += 8;
    }
  }

  if (page.metadata_status === 'extracted') {
    score += 4;
  } else if (page.metadata_status === 'partial') {
    score += 2;
  }

  if (page.page_type !== 'unknown') {
    score += 2;
  }

  return score;
}

function selectRelevantPages(
  pages: readonly PageRecord[],
  message: string,
  currentUrl?: string,
): GroundedPageSummary[] {
  const tokens = tokenizeQuery(message);
  const scored = pages
    .map((page) => ({
      page,
      score: scorePageRelevance(page, tokens, currentUrl),
    }))
    .sort((a, b) => b.score - a.score || a.page.id - b.page.id);

  const selected: PageRecord[] = [];
  const seenIds = new Set<number>();

  // First include top scored pages up to 18.
  for (const item of scored) {
    if (selected.length >= 18) {
      break;
    }
    if (!seenIds.has(item.page.id)) {
      seenIds.add(item.page.id);
      selected.push(item.page);
    }
  }

  // Ensure key structural categories remain represented if discovered.
  const priorityCategories = [
    'homepage',
    'pagination_page',
    'data_api_page',
    'form_page',
    'category_listing',
    'documentation_page',
    'search_page',
    'product_detail',
    'login_page',
  ];

  for (const category of priorityCategories) {
    if (selected.length >= MAX_CONTEXT_PAGES) {
      break;
    }
    const candidate = pages.find(
      (p) => p.page_type === category && !seenIds.has(p.id),
    );
    if (candidate) {
      seenIds.add(candidate.id);
      selected.push(candidate);
    }
  }

  // Fill remaining slots if there are more scored pages.
  for (const item of scored) {
    if (selected.length >= MAX_CONTEXT_PAGES) {
      break;
    }
    if (!seenIds.has(item.page.id)) {
      seenIds.add(item.page.id);
      selected.push(item.page);
    }
  }

  return selected.map((page) => ({
    id: page.id,
    url: page.url,
    path: page.path,
    title: page.title,
    description: page.description,
    h1: page.h1,
    pageType: page.page_type,
  }));
}

function deriveWebsiteCapabilities(
  allPages: readonly PageRecord[],
  elements: readonly GroundedElementSummary[],
): WebsiteCapabilityFlags {
  const hasProductListings = allPages.some((p) => p.page_type === 'category_listing');
  const hasProductDetails = allPages.some((p) => p.page_type === 'product_detail');
  const hasSearchPage = allPages.some((p) => p.page_type === 'search_page');
  const hasPaginationPages = allPages.some((p) => p.page_type === 'pagination_page');
  const hasDocumentationPages = allPages.some((p) => p.page_type === 'documentation_page');
  const hasForms =
    allPages.some((p) => p.page_type === 'form_page') ||
    elements.some((el) => el.elementType === 'form' || el.elementType === 'input');
  const hasSortableTables = allPages.some((p) =>
    p.path.toLowerCase().includes('sortable') || p.path.toLowerCase().includes('tables'),
  );

  const hasSearchControls =
    hasSearchPage ||
    elements.some((el) => {
      const text = `${el.accessibleName ?? ''} ${el.text ?? ''} ${el.selector}`.toLowerCase();
      return (
        (el.elementType === 'input' || el.elementType === 'search') &&
        (text.includes('search') || text.includes('query') || text.includes('find'))
      );
    });

  // Only genuine form/select filter inputs count as filter controls (not navigation links).
  const hasFilterControls = elements.some((el) => {
    const type = el.elementType.toLowerCase();
    if (type !== 'input' && type !== 'select') {
      return false;
    }
    const text = `${el.accessibleName ?? ''} ${el.selector}`.toLowerCase();
    return (
      type === 'select' ||
      text.includes('filter') ||
      text.includes('price') ||
      text.includes('min') ||
      text.includes('max')
    );
  });

  const hasSortControls =
    hasSortableTables ||
    elements.some((el) => {
      const type = el.elementType.toLowerCase();
      if (type !== 'select' && type !== 'button') {
        return false;
      }
      const text = `${el.accessibleName ?? ''} ${el.text ?? ''} ${el.selector}`.toLowerCase();
      return text.includes('sort') || text.includes('order');
    });

  return {
    hasProductListings,
    hasProductDetails,
    hasSearchControls,
    hasFilterControls,
    hasSortControls,
    hasForms,
    hasSortableTables,
    hasPaginationPages,
    hasDocumentationPages,
  };
}

function selectRelevantElements(
  elements: readonly GroundedElementSummary[],
  message: string,
  relevantPages: readonly GroundedPageSummary[],
  currentUrl?: string,
): GroundedElementSummary[] {
  if (elements.length <= MAX_CONTEXT_ELEMENTS) {
    return [...elements];
  }

  const tokens = tokenizeQuery(message);
  const relevantUrlSet = new Set(relevantPages.map((p) => p.url));

  const scored = elements.map((el, index) => {
    let score = 0;
    if (currentUrl && el.pageUrl === currentUrl) {
      score += 20;
    } else if (relevantUrlSet.has(el.pageUrl)) {
      score += 10;
    }

    const haystack = [el.accessibleName ?? '', el.text ?? '', el.selector, el.pageUrl]
      .join(' ')
      .toLowerCase();

    for (const token of tokens) {
      if (haystack.includes(token)) {
        score += 25;
      }
    }

    if (
      el.elementType === 'product_name' ||
      el.elementType === 'product_price' ||
      el.elementType === 'product_rating'
    ) {
      const wantsProductInfo = tokens.some((t) =>
        [
          'product',
          'name',
          'price',
          'rating',
          'star',
          'stars',
          'extract',
          'laptop',
          'phone',
          'headphone',
          'camera',
          'cheapest',
          'expensive',
          'highest',
          'rated',
        ].includes(t),
      );
      if (wantsProductInfo) {
        score += 30;
      }
    }

    if (el.isVisible) {
      score += 2;
    }

    return { el, score, index };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, MAX_CONTEXT_ELEMENTS).map((item) => item.el);
}

/**
 * Retrieves compact, factual website intelligence from D1 for AI intent grounding.
 * Never fabricates pages, controls, or capabilities when D1 records are empty.
 */
export async function buildWebsiteContextSummary(options: {
  db: D1Database;
  domain: string;
  message: string;
  currentUrl?: string;
}): Promise<WebsiteContextSummary> {
  const website = await getWebsiteByDomain(options.db, options.domain);
  if (!website) {
    return {
      domain: options.domain,
      discoveryCompleted: false,
      lastCrawledAt: null,
      totalPages: 0,
      categories: [],
      relevantPages: [],
      interactiveElements: [],
      capabilities: {
        hasProductListings: false,
        hasProductDetails: false,
        hasSearchControls: false,
        hasFilterControls: false,
        hasSortControls: false,
        hasForms: false,
        hasSortableTables: false,
        hasPaginationPages: false,
        hasDocumentationPages: false,
      },
    };
  }

  const [allPages, categories, rawElements] = await Promise.all([
    getAllWebsitePagesCompact(options.db, website.id),
    getPageCategoryCounts(options.db, website.id),
    getWebsiteInteractiveElements(
      options.db,
      website.id,
      options.currentUrl,
      MAX_D1_ELEMENT_POOL,
    ),
  ]);

  const relevantPages = selectRelevantPages(
    allPages,
    options.message,
    options.currentUrl,
  );

  const mappedElements: GroundedElementSummary[] = rawElements.map((el) => ({
    pageId: el.page_id,
    pageUrl: el.page_url,
    elementType: el.element_type,
    accessibleName: el.accessible_name,
    text: el.text,
    selector: el.selector,
    isVisible: el.is_visible === 1,
    isDisabled: el.is_disabled === 1,
  }));

  const interactiveElements = selectRelevantElements(
    mappedElements,
    options.message,
    relevantPages,
    options.currentUrl,
  );

  const capabilities = deriveWebsiteCapabilities(allPages, mappedElements);

  return {
    domain: options.domain,
    discoveryCompleted: allPages.length > 0,
    lastCrawledAt: website.last_crawled_at,
    totalPages: allPages.length,
    categories,
    relevantPages,
    interactiveElements,
    capabilities,
  };
}
