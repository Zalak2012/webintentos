-- WebIntentOS Phase 5: Browser Workflow Execution Log Schema
-- Stores authorized workflow executions, step-by-step logs, and extracted results.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workflow_executions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id TEXT NOT NULL UNIQUE,
  workflow_id TEXT NOT NULL,
  website_id INTEGER,
  domain TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending',
  summary TEXT,
  error_message TEXT,
  log_json TEXT NOT NULL DEFAULT '[]',
  extracted_data_json TEXT NOT NULL DEFAULT '[]',
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (website_id) REFERENCES websites(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_workflow_executions_domain_started
  ON workflow_executions(domain, started_at DESC);
