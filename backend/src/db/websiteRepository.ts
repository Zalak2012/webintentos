import type {
  CacheMetadataRecord,
  CrawlJobRecord,
  ExecutionStatus,
  MetadataExtractionStatus,
  PageCategory,
  PageElementRecord,
  PageRecord,
  WebsiteRecord,
  WorkflowExecutionRecord,
} from '../types';

export interface UpsertPageInput {
  url: string;
  path: string;
  title: string | null;
  description: string | null;
  canonicalUrl: string | null;
  h1: string | null;
  pageType: PageCategory;
  classificationConfidence: number;
  classificationReason: string;
  httpStatus: number | null;
  metadataStatus: MetadataExtractionStatus;
  metadataError: string | null;
  sourceSitemap: string | null;
  lastModified: string | null;
  lastCrawledAt: string | null;
}

export interface UpsertElementInput {
  elementType: string;
  accessibleName: string | null;
  text: string | null;
  selector: string;
  attributesJson: string;
  isVisible: boolean;
  isDisabled: boolean;
}

export async function getWebsiteByDomain(
  db: D1Database,
  domain: string,
): Promise<WebsiteRecord | null> {
  const row = await db
    .prepare('SELECT * FROM websites WHERE domain = ? LIMIT 1')
    .bind(domain)
    .first<WebsiteRecord>();
  return row ?? null;
}

export async function upsertWebsite(
  db: D1Database,
  domain: string,
  sitemapUrl: string,
  nowIso: string,
): Promise<WebsiteRecord> {
  await db
    .prepare(
      `INSERT INTO websites (domain, sitemap_url, last_crawled_at, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?)
       ON CONFLICT(domain) DO UPDATE SET
         sitemap_url = excluded.sitemap_url,
         updated_at = excluded.updated_at`,
    )
    .bind(domain, sitemapUrl, nowIso, nowIso)
    .run();

  const record = await getWebsiteByDomain(db, domain);
  if (!record) {
    throw new Error(`Failed to retrieve website record for ${domain}`);
  }
  return record;
}

export async function markWebsiteCrawled(
  db: D1Database,
  websiteId: number,
  crawledAtIso: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE websites
       SET last_crawled_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(crawledAtIso, crawledAtIso, websiteId)
    .run();
}

export async function createCrawlJob(
  db: D1Database,
  websiteId: number,
  startedAtIso: string,
): Promise<number> {
  const result = await db
    .prepare(
      `INSERT INTO crawl_jobs (website_id, status, started_at, pages_discovered, pages_processed)
       VALUES (?, 'running', ?, 0, 0)`,
    )
    .bind(websiteId, startedAtIso)
    .run();

  const id = Number(result.meta?.last_row_id ?? 0);
  if (!id) {
    const latest = await db
      .prepare('SELECT id FROM crawl_jobs WHERE website_id = ? ORDER BY id DESC LIMIT 1')
      .bind(websiteId)
      .first<{ id: number }>();
    return latest?.id ?? 0;
  }
  return id;
}

export async function completeCrawlJob(
  db: D1Database,
  jobId: number,
  status: 'completed' | 'failed',
  pagesDiscovered: number,
  pagesProcessed: number,
  errorMessage: string | null,
  completedAtIso: string,
): Promise<void> {
  if (!jobId) {
    return;
  }
  await db
    .prepare(
      `UPDATE crawl_jobs
       SET status = ?, completed_at = ?, pages_discovered = ?, pages_processed = ?, error_message = ?
       WHERE id = ?`,
    )
    .bind(status, completedAtIso, pagesDiscovered, pagesProcessed, errorMessage, jobId)
    .run();
}

export async function getLatestCrawlJob(
  db: D1Database,
  websiteId: number,
): Promise<CrawlJobRecord | null> {
  const row = await db
    .prepare(
      `SELECT * FROM crawl_jobs
       WHERE website_id = ?
       ORDER BY id DESC
       LIMIT 1`,
    )
    .bind(websiteId)
    .first<CrawlJobRecord>();
  return row ?? null;
}

export async function upsertDiscoveredPages(
  db: D1Database,
  websiteId: number,
  pages: readonly UpsertPageInput[],
  nowIso: string,
): Promise<void> {
  if (pages.length === 0) {
    return;
  }

  const stmt = db.prepare(
    `INSERT INTO pages (
       website_id, url, path, title, description, canonical_url, h1,
       page_type, classification_confidence, classification_reason,
       http_status, metadata_status, metadata_error,
       source_sitemap, last_modified, last_crawled_at, created_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(website_id, url) DO UPDATE SET
       path = excluded.path,
       title = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.title
         ELSE excluded.title
       END,
       description = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.description
         ELSE excluded.description
       END,
       canonical_url = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.canonical_url
         ELSE excluded.canonical_url
       END,
       h1 = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.h1
         ELSE excluded.h1
       END,
       page_type = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.page_type
         ELSE excluded.page_type
       END,
       classification_confidence = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.classification_confidence
         ELSE excluded.classification_confidence
       END,
       classification_reason = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.classification_reason
         ELSE excluded.classification_reason
       END,
       http_status = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.http_status
         ELSE excluded.http_status
       END,
       metadata_status = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.metadata_status
         ELSE excluded.metadata_status
       END,
       metadata_error = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.metadata_error
         ELSE excluded.metadata_error
       END,
       source_sitemap = COALESCE(excluded.source_sitemap, pages.source_sitemap),
       last_modified = COALESCE(excluded.last_modified, pages.last_modified),
       last_crawled_at = CASE
         WHEN excluded.metadata_status = 'pending' AND pages.metadata_status != 'pending'
           THEN pages.last_crawled_at
         ELSE COALESCE(excluded.last_crawled_at, pages.last_crawled_at)
       END,
       updated_at = excluded.updated_at`,
  );

  // Batch in chunks of 50 statements to stay comfortably within D1 batch limits.
  const CHUNK_SIZE = 50;
  for (let i = 0; i < pages.length; i += CHUNK_SIZE) {
    const chunk = pages.slice(i, i + CHUNK_SIZE);
    await db.batch(
      chunk.map((page) =>
        stmt.bind(
          websiteId,
          page.url,
          page.path,
          page.title,
          page.description,
          page.canonicalUrl,
          page.h1,
          page.pageType,
          page.classificationConfidence,
          page.classificationReason,
          page.httpStatus,
          page.metadataStatus,
          page.metadataError,
          page.sourceSitemap,
          page.lastModified,
          page.lastCrawledAt,
          nowIso,
          nowIso,
        ),
      ),
    );
  }
}

export async function listWebsitePages(
  db: D1Database,
  websiteId: number,
  options: { page: number; limit: number; category?: string },
): Promise<{ pages: PageRecord[]; total: number }> {
  const offset = (options.page - 1) * options.limit;

  if (options.category) {
    const countRow = await db
      .prepare('SELECT COUNT(*) as count FROM pages WHERE website_id = ? AND page_type = ?')
      .bind(websiteId, options.category)
      .first<{ count: number }>();

    const rows = await db
      .prepare(
        `SELECT * FROM pages
         WHERE website_id = ? AND page_type = ?
         ORDER BY id ASC
         LIMIT ? OFFSET ?`,
      )
      .bind(websiteId, options.category, options.limit, offset)
      .all<PageRecord>();

    return {
      pages: rows.results ?? [],
      total: Number(countRow?.count ?? 0),
    };
  }

  const countRow = await db
    .prepare('SELECT COUNT(*) as count FROM pages WHERE website_id = ?')
    .bind(websiteId)
    .first<{ count: number }>();

  const rows = await db
    .prepare(
      `SELECT * FROM pages
       WHERE website_id = ?
       ORDER BY id ASC
       LIMIT ? OFFSET ?`,
    )
    .bind(websiteId, options.limit, offset)
    .all<PageRecord>();

  return {
    pages: rows.results ?? [],
    total: Number(countRow?.count ?? 0),
  };
}

export async function getAllWebsitePagesCompact(
  db: D1Database,
  websiteId: number,
): Promise<PageRecord[]> {
  const rows = await db
    .prepare('SELECT * FROM pages WHERE website_id = ? ORDER BY id ASC')
    .bind(websiteId)
    .all<PageRecord>();
  return rows.results ?? [];
}

export async function getPageById(
  db: D1Database,
  pageId: number,
): Promise<PageRecord | null> {
  const row = await db
    .prepare('SELECT * FROM pages WHERE id = ? LIMIT 1')
    .bind(pageId)
    .first<PageRecord>();
  return row ?? null;
}

export async function getPageByUrl(
  db: D1Database,
  websiteId: number,
  url: string,
): Promise<PageRecord | null> {
  const row = await db
    .prepare('SELECT * FROM pages WHERE website_id = ? AND url = ? LIMIT 1')
    .bind(websiteId, url)
    .first<PageRecord>();
  return row ?? null;
}

export async function getPageElements(
  db: D1Database,
  pageId: number,
): Promise<PageElementRecord[]> {
  const rows = await db
    .prepare('SELECT * FROM page_elements WHERE page_id = ? ORDER BY id ASC')
    .bind(pageId)
    .all<PageElementRecord>();
  return rows.results ?? [];
}

export async function replacePageElements(
  db: D1Database,
  pageId: number,
  elements: readonly UpsertElementInput[],
  inspectedAtIso: string,
): Promise<void> {
  const deleteStmt = db
    .prepare('DELETE FROM page_elements WHERE page_id = ?')
    .bind(pageId);

  if (elements.length === 0) {
    await deleteStmt.run();
    return;
  }

  const insertStmt = db.prepare(
    `INSERT INTO page_elements (
       page_id, element_type, accessible_name, text, selector,
       attributes_json, is_visible, is_disabled, inspected_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const firstChunk = elements.slice(0, 49);
  await db.batch([
    deleteStmt,
    ...firstChunk.map((el) =>
      insertStmt.bind(
        pageId,
        el.elementType,
        el.accessibleName,
        el.text,
        el.selector,
        el.attributesJson,
        el.isVisible ? 1 : 0,
        el.isDisabled ? 1 : 0,
        inspectedAtIso,
      ),
    ),
  ]);

  for (let i = 49; i < elements.length; i += 50) {
    const chunk = elements.slice(i, i + 50);
    await db.batch(
      chunk.map((el) =>
        insertStmt.bind(
          pageId,
          el.elementType,
          el.accessibleName,
          el.text,
          el.selector,
          el.attributesJson,
          el.isVisible ? 1 : 0,
          el.isDisabled ? 1 : 0,
          inspectedAtIso,
        ),
      ),
    );
  }
}

export async function getPageCategoryCounts(
  db: D1Database,
  websiteId: number,
): Promise<Array<{ category: PageCategory; count: number }>> {
  const rows = await db
    .prepare(
      `SELECT page_type as category, COUNT(*) as count
       FROM pages
       WHERE website_id = ?
       GROUP BY page_type
       ORDER BY count DESC, category ASC`,
    )
    .bind(websiteId)
    .all<{ category: PageCategory; count: number }>();

  return (rows.results ?? []).map((row) => ({
    category: row.category,
    count: Number(row.count),
  }));
}

export async function getTotalElementCountForWebsite(
  db: D1Database,
  websiteId: number,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) as count
       FROM page_elements pe
       INNER JOIN pages p ON p.id = pe.page_id
       WHERE p.website_id = ?`,
    )
    .bind(websiteId)
    .first<{ count: number }>();

  return Number(row?.count ?? 0);
}

export interface PageElementWithUrlRecord extends PageElementRecord {
  page_url: string;
}

export async function getWebsiteInteractiveElements(
  db: D1Database,
  websiteId: number,
  preferredPageUrl?: string,
  limit = 45,
): Promise<PageElementWithUrlRecord[]> {
  const rows = await db
    .prepare(
      `SELECT pe.*, p.url as page_url
       FROM page_elements pe
       INNER JOIN pages p ON p.id = pe.page_id
       WHERE p.website_id = ? AND pe.is_disabled = 0
       ORDER BY
         CASE WHEN p.url = ? THEN 0 ELSE 1 END ASC,
         pe.is_visible DESC,
         pe.id ASC
       LIMIT ?`,
    )
    .bind(websiteId, preferredPageUrl ?? '', limit)
    .all<PageElementWithUrlRecord>();

  return rows.results ?? [];
}

export async function getCacheMetadata(
  db: D1Database,
  cacheKey: string,
): Promise<CacheMetadataRecord | null> {
  const row = await db
    .prepare('SELECT * FROM cache_metadata WHERE cache_key = ? LIMIT 1')
    .bind(cacheKey)
    .first<CacheMetadataRecord>();
  return row ?? null;
}

export function isCacheValid(
  cacheEntry: CacheMetadataRecord | null,
  now: Date = new Date(),
): boolean {
  if (!cacheEntry) {
    return false;
  }
  const expiresMs = Date.parse(cacheEntry.expires_at);
  return Number.isFinite(expiresMs) && expiresMs > now.getTime();
}

export async function upsertCacheMetadata(
  db: D1Database,
  cacheKey: string,
  ttlSeconds: number,
  source: string,
  now: Date = new Date(),
): Promise<CacheMetadataRecord> {
  const fetchedAtIso = now.toISOString();
  const expiresAtIso = new Date(now.getTime() + ttlSeconds * 1000).toISOString();

  await db
    .prepare(
      `INSERT INTO cache_metadata (cache_key, last_fetched_at, expires_at, source, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         last_fetched_at = excluded.last_fetched_at,
         expires_at = excluded.expires_at,
         source = excluded.source`,
    )
    .bind(cacheKey, fetchedAtIso, expiresAtIso, source, fetchedAtIso)
    .run();

  const updated = await getCacheMetadata(db, cacheKey);
  if (!updated) {
    throw new Error(`Failed to read cache_metadata for ${cacheKey}`);
  }
  return updated;
}

export async function createWorkflowExecutionRecord(
  db: D1Database,
  input: {
    executionId: string;
    workflowId: string;
    websiteId: number | null;
    domain: string;
    status: ExecutionStatus;
    summary: string | null;
    originalRequest?: string | null;
    detectedIntentJson?: string;
    plannedWorkflowJson?: string;
    approvalsJson?: string;
    nowIso: string;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO workflow_executions (
         execution_id, workflow_id, website_id, domain, status, summary,
         log_json, extracted_data_json, original_request, detected_intent_json,
         planned_workflow_json, approvals_json, verification_results_json, recovery_attempts_json,
         started_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?, ?, '[]', '[]', ?, ?)`,
    )
    .bind(
      input.executionId,
      input.workflowId,
      input.websiteId,
      input.domain,
      input.status,
      input.summary,
      input.originalRequest ?? null,
      input.detectedIntentJson ?? '{}',
      input.plannedWorkflowJson ?? '{}',
      input.approvalsJson ?? '[]',
      input.nowIso,
      input.nowIso,
    )
    .run();
}

export async function getWorkflowExecutionById(
  db: D1Database,
  executionId: string,
): Promise<WorkflowExecutionRecord | null> {
  const row = await db
    .prepare('SELECT * FROM workflow_executions WHERE execution_id = ? LIMIT 1')
    .bind(executionId)
    .first<WorkflowExecutionRecord>();
  return row ?? null;
}

export async function listWorkflowExecutions(
  db: D1Database,
  domain: string,
  limit = 20,
): Promise<WorkflowExecutionRecord[]> {
  const safeLimit = Math.min(50, Math.max(1, limit));
  const rows = await db
    .prepare(
      `SELECT * FROM workflow_executions
       WHERE domain = ?
       ORDER BY started_at DESC, id DESC
       LIMIT ?`,
    )
    .bind(domain, safeLimit)
    .all<WorkflowExecutionRecord>();
  return rows.results ?? [];
}

export async function reconcileStaleWorkflowExecutions(
  db: D1Database,
  domain: string,
  staleBeforeIso: string,
  nowIso: string,
): Promise<number> {
  const res = await db
    .prepare(
      `UPDATE workflow_executions
       SET status = 'Failed',
           error_message = COALESCE(
             error_message,
             'Execution did not report completion before timing out or being interrupted.'
           ),
           summary = 'Execution marked failed after missing terminal completion callback.',
           updated_at = ?,
           completed_at = COALESCE(completed_at, ?)
       WHERE domain = ?
         AND status IN ('Pending', 'Running')
         AND completed_at IS NULL
         AND updated_at < ?`,
    )
    .bind(nowIso, nowIso, domain, staleBeforeIso)
    .run();

  return Number(res.meta?.changes ?? 0);
}

export async function updateWorkflowExecutionLog(
  db: D1Database,
  input: {
    executionId: string;
    domain: string;
    status: ExecutionStatus;
    summary: string | null;
    errorMessage: string | null;
    logJson: string;
    extractedDataJson: string;
    approvalsJson?: string | null;
    verificationResultsJson?: string | null;
    recoveryAttemptsJson?: string | null;
    nowIso: string;
    completedAtIso: string | null;
  },
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE workflow_executions
       SET status = ?,
           summary = ?,
           error_message = ?,
           log_json = ?,
           extracted_data_json = ?,
           approvals_json = COALESCE(?, approvals_json),
           verification_results_json = COALESCE(?, verification_results_json),
           recovery_attempts_json = COALESCE(?, recovery_attempts_json),
           updated_at = ?,
           completed_at = COALESCE(?, completed_at)
       WHERE execution_id = ? AND domain = ?`,
    )
    .bind(
      input.status,
      input.summary,
      input.errorMessage,
      input.logJson,
      input.extractedDataJson,
      input.approvalsJson ?? null,
      input.verificationResultsJson ?? null,
      input.recoveryAttemptsJson ?? null,
      input.nowIso,
      input.completedAtIso,
      input.executionId,
      input.domain,
    )
    .run();

  return Number(res.meta?.changes ?? 0) > 0;
}
