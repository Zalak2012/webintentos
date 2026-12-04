-- WebIntentOS Phase 3: Website Intelligence & D1 Caching Schema
-- Normalized SQLite schema for Cloudflare D1.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS websites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL UNIQUE,
  sitemap_url TEXT NOT NULL,
  last_crawled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  website_id INTEGER NOT NULL,
  url TEXT NOT NULL,
  path TEXT NOT NULL,
  title TEXT,
  description TEXT,
  canonical_url TEXT,
  h1 TEXT,
  page_type TEXT NOT NULL DEFAULT 'unknown',
  classification_confidence REAL NOT NULL DEFAULT 0.0,
  classification_reason TEXT NOT NULL,
  http_status INTEGER,
  metadata_status TEXT NOT NULL DEFAULT 'pending',
  metadata_error TEXT,
  source_sitemap TEXT,
  last_modified TEXT,
  last_crawled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (website_id) REFERENCES websites(id) ON DELETE CASCADE,
  UNIQUE (website_id, url)
);

CREATE INDEX IF NOT EXISTS idx_pages_website_type
  ON pages(website_id, page_type);

CREATE INDEX IF NOT EXISTS idx_pages_website_path
  ON pages(website_id, path);

CREATE TABLE IF NOT EXISTS page_elements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id INTEGER NOT NULL,
  element_type TEXT NOT NULL,
  accessible_name TEXT,
  text TEXT,
  selector TEXT NOT NULL,
  attributes_json TEXT NOT NULL,
  is_visible INTEGER NOT NULL DEFAULT 1,
  is_disabled INTEGER NOT NULL DEFAULT 0,
  inspected_at TEXT NOT NULL,
  FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_page_elements_page
  ON page_elements(page_id);

CREATE TABLE IF NOT EXISTS crawl_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  website_id INTEGER NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  pages_discovered INTEGER NOT NULL DEFAULT 0,
  pages_processed INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  FOREIGN KEY (website_id) REFERENCES websites(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_crawl_jobs_website_started
  ON crawl_jobs(website_id, started_at DESC);

CREATE TABLE IF NOT EXISTS cache_metadata (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cache_key TEXT NOT NULL UNIQUE,
  last_fetched_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cache_metadata_expires
  ON cache_metadata(expires_at);
