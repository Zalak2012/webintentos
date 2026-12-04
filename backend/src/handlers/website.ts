import { resolveCanonicalWebsiteDomain } from '../config/env';
import {
  getAllWebsitePagesCompact,
  getLatestCrawlJob,
  getPageById,
  getPageByUrl,
  getPageCategoryCounts,
  getPageElements,
  getTotalElementCountForWebsite,
  getWebsiteByDomain,
  listWebsitePages,
  replacePageElements,
  upsertDiscoveredPages,
  upsertWebsite,
  type UpsertElementInput,
} from '../db/websiteRepository';
import { classifyPage } from '../services/classificationService';
import {
  getWebsiteStatusSummary,
  runWebsiteDiscovery,
} from '../services/discoveryService';
import type { InspectedElementInput, RuntimeConfig, WorkerEnv } from '../types';
import { HttpError, jsonSuccess } from '../utils/response';
import { validateCrawlUrl } from '../utils/urlSecurity';
import { normalizeDomain } from '../utils/validation';

const MAX_INSPECT_ELEMENTS = 150;
const SENSITIVE_ATTR_KEYS = new Set([
  'value',
  'password',
  'token',
  'csrf',
  'secret',
  'cookie',
  'authorization',
  'auth',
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

function resolveSupportedRequestDomain(
  rawDomain: string | null | undefined,
  config: RuntimeConfig,
): string {
  const candidate = rawDomain
    ? normalizeDomain(rawDomain)
    : config.supportedDomains[0];

  if (!candidate) {
    throw new HttpError(400, 'INVALID_DOMAIN', 'A supported domain is required.');
  }

  if (!config.supportedDomains.includes(candidate)) {
    throw new HttpError(
      403,
      'UNSUPPORTED_DOMAIN',
      `Domain "${candidate}" is not supported by WebIntentOS.`,
    );
  }

  return resolveCanonicalWebsiteDomain(candidate, config.supportedDomains);
}

async function readOptionalDomainBody(request: Request): Promise<string | undefined> {
  const text = await request.text();
  if (!text.trim()) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  const domain = (parsed as Record<string, unknown>).domain;
  if (domain !== undefined && typeof domain !== 'string') {
    throw new HttpError(400, 'INVALID_DOMAIN', 'Field "domain" must be a string.');
  }
  return domain;
}

function clampString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.slice(0, maxLength);
}

function sanitizeAttributes(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const clean: Record<string, string> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 12);
  for (const [key, val] of entries) {
    const lowerKey = key.trim().toLowerCase();
    if (!lowerKey || SENSITIVE_ATTR_KEYS.has(lowerKey)) {
      continue;
    }
    if (typeof val === 'string' && val.trim()) {
      clean[lowerKey] = val.trim().slice(0, 200);
    }
  }
  return clean;
}

function validateInspectedElements(rawElements: unknown): UpsertElementInput[] {
  if (!Array.isArray(rawElements)) {
    throw new HttpError(400, 'INVALID_ELEMENTS', 'Field "elements" must be an array.');
  }

  const limited = rawElements.slice(0, MAX_INSPECT_ELEMENTS);
  const sanitized: UpsertElementInput[] = [];

  for (const item of limited) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }
    const candidate = item as Partial<InspectedElementInput>;
    const selector = clampString(candidate.selector, 240);
    const elementType = clampString(candidate.elementType ?? candidate.tag, 40);

    if (!selector || !elementType) {
      continue;
    }

    const attributes = sanitizeAttributes(candidate.attributes);
    sanitized.push({
      elementType: elementType.toLowerCase(),
      accessibleName: clampString(candidate.accessibleName, 160),
      text: clampString(candidate.text, 160),
      selector,
      attributesJson: JSON.stringify(attributes),
      isVisible: Boolean(candidate.isVisible),
      isDisabled: Boolean(candidate.isDisabled),
    });
  }

  return sanitized;
}

export async function handleWebsiteStatus(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const db = requireDb(env);
  const url = new URL(request.url);
  const domain = resolveSupportedRequestDomain(url.searchParams.get('domain'), config);

  const summary = await getWebsiteStatusSummary({ db, config, domain });
  return jsonSuccess(summary, 200, corsHeaders);
}

export async function handleWebsiteDiscover(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const db = requireDb(env);
  const requestedDomain = await readOptionalDomainBody(request);
  const domain = resolveSupportedRequestDomain(requestedDomain, config);

  const result = await runWebsiteDiscovery({
    db,
    config,
    domain,
    forceRefresh: false,
  });

  return jsonSuccess(result, 200, corsHeaders);
}

export async function handleWebsiteRefresh(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const db = requireDb(env);
  const requestedDomain = await readOptionalDomainBody(request);
  const domain = resolveSupportedRequestDomain(requestedDomain, config);

  const result = await runWebsiteDiscovery({
    db,
    config,
    domain,
    forceRefresh: true,
  });

  return jsonSuccess(result, 200, corsHeaders);
}

export async function handleWebsitePages(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const db = requireDb(env);
  const url = new URL(request.url);
  const domain = resolveSupportedRequestDomain(url.searchParams.get('domain'), config);

  const pageParam = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
  const limitParam = Number.parseInt(url.searchParams.get('limit') ?? '20', 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;
  const limit =
    Number.isFinite(limitParam) && limitParam > 0 ? Math.min(100, limitParam) : 20;
  const category = url.searchParams.get('category')?.trim() || undefined;

  const website = await getWebsiteByDomain(db, domain);
  if (!website) {
    return jsonSuccess(
      {
        domain,
        pages: [],
        pagination: { page, limit, total: 0, totalPages: 0 },
      },
      200,
      corsHeaders,
    );
  }

  const { pages, total } = await listWebsitePages(db, website.id, {
    page,
    limit,
    category,
  });

  return jsonSuccess(
    {
      domain,
      pages,
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    },
    200,
    corsHeaders,
  );
}

export async function handleWebsitePageDetail(
  pageIdRaw: string,
  env: WorkerEnv,
  corsHeaders: Headers,
): Promise<Response> {
  const db = requireDb(env);
  const pageId = Number.parseInt(pageIdRaw, 10);
  if (!Number.isFinite(pageId) || pageId <= 0 || String(pageId) !== pageIdRaw) {
    throw new HttpError(400, 'INVALID_PAGE_ID', 'Page ID must be a positive integer.');
  }

  const page = await getPageById(db, pageId);
  if (!page) {
    throw new HttpError(404, 'PAGE_NOT_FOUND', `Page with id ${pageId} was not found.`);
  }

  const elements = await getPageElements(db, page.id);
  return jsonSuccess({ page, elements }, 200, corsHeaders);
}

export async function handleWebsiteStructure(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const db = requireDb(env);
  const url = new URL(request.url);
  const domain = resolveSupportedRequestDomain(url.searchParams.get('domain'), config);

  const website = await getWebsiteByDomain(db, domain);
  if (!website) {
    return jsonSuccess(
      {
        website: null,
        domain,
        discoveryCompleted: false,
        statistics: {
          totalPages: 0,
          metadataExtractedCount: 0,
          metadataPartialCount: 0,
          metadataFailedCount: 0,
          metadataPendingCount: 0,
          elementsCount: 0,
          latestCrawlJob: null,
        },
        categories: [],
        pages: [],
      },
      200,
      corsHeaders,
    );
  }

  const [pages, categories, latestCrawlJob, elementsCount] = await Promise.all([
    getAllWebsitePagesCompact(db, website.id),
    getPageCategoryCounts(db, website.id),
    getLatestCrawlJob(db, website.id),
    getTotalElementCountForWebsite(db, website.id),
  ]);

  const statistics = {
    totalPages: pages.length,
    metadataExtractedCount: pages.filter((p) => p.metadata_status === 'extracted').length,
    metadataPartialCount: pages.filter((p) => p.metadata_status === 'partial').length,
    metadataFailedCount: pages.filter((p) => p.metadata_status === 'failed').length,
    metadataPendingCount: pages.filter((p) => p.metadata_status === 'pending').length,
    elementsCount,
    latestCrawlJob,
  };

  return jsonSuccess(
    {
      website,
      domain,
      discoveryCompleted: pages.length > 0,
      statistics,
      categories,
      pages: pages.map((p) => ({
        id: p.id,
        url: p.url,
        path: p.path,
        title: p.title,
        pageType: p.page_type,
        classificationConfidence: p.classification_confidence,
        metadataStatus: p.metadata_status,
        httpStatus: p.http_status,
      })),
    },
    200,
    corsHeaders,
  );
}

export async function handleWebsiteInspect(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const db = requireDb(env);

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

  const body = parsed as Record<string, unknown>;
  if (typeof body.url !== 'string') {
    throw new HttpError(400, 'INVALID_URL', 'Field "url" must be a string.');
  }

  const validatedUrl = validateCrawlUrl(body.url, config.supportedDomains);
  const canonicalDomain = resolveCanonicalWebsiteDomain(
    validatedUrl.hostname,
    config.supportedDomains,
  );
  const canonicalPageUrl = `https://${canonicalDomain}${validatedUrl.path}`;
  const title = clampString(body.title, 200);
  const elements = validateInspectedElements(body.elements);

  const nowIso = new Date().toISOString();
  const website = await upsertWebsite(
    db,
    canonicalDomain,
    `https://${canonicalDomain}/sitemap.xml`,
    nowIso,
  );

  let page = await getPageByUrl(db, website.id, canonicalPageUrl);
  if (!page) {
    const classification = classifyPage({
      path: validatedUrl.path,
      title,
      httpStatus: 200,
    });
    await upsertDiscoveredPages(
      db,
      website.id,
      [
        {
          url: canonicalPageUrl,
          path: validatedUrl.path,
          title,
          description: null,
          canonicalUrl: null,
          h1: null,
          pageType: classification.pageType,
          classificationConfidence: classification.confidence,
          classificationReason: classification.reason,
          httpStatus: 200,
          metadataStatus: title ? 'partial' : 'pending',
          metadataError: null,
          sourceSitemap: null,
          lastModified: null,
          lastCrawledAt: nowIso,
        },
      ],
      nowIso,
    );
    page = await getPageByUrl(db, website.id, canonicalPageUrl);
  }

  if (!page) {
    throw new Error('Failed to resolve inspected page record.');
  }

  await replacePageElements(db, page.id, elements, nowIso);

  return jsonSuccess(
    {
      pageId: page.id,
      url: page.url,
      domain: canonicalDomain,
      elementsStored: elements.length,
      inspectedAt: nowIso,
    },
    200,
    corsHeaders,
  );
}
