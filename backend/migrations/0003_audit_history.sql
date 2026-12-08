-- WebIntentOS Phase 6: Execution Audit History Columns
-- Extends workflow_executions with original request, detected intent, planned workflow,
-- user approvals/rejections, step verification results, and recovery attempt logs.

ALTER TABLE workflow_executions ADD COLUMN original_request TEXT;
ALTER TABLE workflow_executions ADD COLUMN detected_intent_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE workflow_executions ADD COLUMN planned_workflow_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE workflow_executions ADD COLUMN approvals_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE workflow_executions ADD COLUMN verification_results_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE workflow_executions ADD COLUMN recovery_attempts_json TEXT NOT NULL DEFAULT '[]';
