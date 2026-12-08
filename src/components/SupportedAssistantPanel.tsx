import React, { useRef } from 'react';
import {
  AlertCircle,
  ArrowUp,
  CheckCircle2,
  Info,
  Loader2,
  Minus,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { EXAMPLE_PROMPTS, PHASE_4_NOTICE } from '../config/constants';
import type {
  AgentInterpretPayload,
  AgentMessagePayload,
  ClarificationActionRequired,
  ExecutionAuditEntry,
  WebsiteDetectionResult,
  WebsiteStatusData,
  WorkflowExecutionState,
} from '../types/extension';
import { BrandLogo } from './BrandLogo';
import {
  WebsiteIntelligenceSection,
  type DomInspectionUiState,
} from './WebsiteIntelligenceSection';
import { WorkflowExecutionCard } from './WorkflowExecutionCard';
import { WorkflowPlanCard } from './WorkflowPlanCard';

interface SupportedAssistantPanelProps {
  detection: WebsiteDetectionResult;
  intentInput: string;
  isSending: boolean;
  loadingStage: string | null;
  interpretResult: AgentInterpretPayload | null;
  executionState: WorkflowExecutionState | null;
  backendResponse: AgentMessagePayload | null;
  errorMessage: string | null;
  aiUnavailableMessage: string | null;
  runtimeError: string | null;
  websiteStatus: WebsiteStatusData | null;
  isLoadingStatus: boolean;
  isDiscovering: boolean;
  intelligenceError: string | null;
  domState: DomInspectionUiState;
  onDiscoverWebsite: () => void;
  onRefreshWebsite: () => void;
  onInspectDom: () => void;
  onExecuteWorkflow: () => void;
  onApproveNavigateAndInspect: (action: ClarificationActionRequired) => void;
  onConfirmSensitiveExecution: () => void;
  onRejectConfirmation?: () => void;
  onCancelExecution: () => void;
  onClearExecution: () => void;
  auditHistory?: ExecutionAuditEntry[] | null;
  isLoadingHistory?: boolean;
  onRefreshHistory?: () => void;
  onIntentInputChange: (value: string) => void;
  onSubmitIntent: (intent: string) => void;
  onClose: () => void;
  onMinimize: () => void;
}

function buildDynamicSuggestedPrompts(
  websiteStatus: WebsiteStatusData | null,
): readonly string[] {
  if (!websiteStatus?.discoveryCompleted || websiteStatus.categories.length === 0) {
    return EXAMPLE_PROMPTS;
  }

  const categorySet = new Set(websiteStatus.categories.map((item) => item.category));
  const prompts: string[] = [];

  if (categorySet.has('pagination_page')) {
    prompts.push('Find pagination test pages.');
  }
  if (categorySet.has('data_api_page')) {
    prompts.push('Search for HTTP & Networking test pages.');
  }
  if (categorySet.has('form_page')) {
    prompts.push('Navigate to form testing pages.');
  }
  if (categorySet.has('category_listing') || categorySet.has('product_detail')) {
    prompts.push('Browse ecommerce product categories.');
  }
  if (categorySet.has('documentation_page') && prompts.length < 4) {
    prompts.push('Find FAQ and documentation pages.');
  }

  return prompts.length > 0 ? prompts.slice(0, 4) : EXAMPLE_PROMPTS;
}

export const SupportedAssistantPanel: React.FC<SupportedAssistantPanelProps> = ({
  detection,
  intentInput,
  isSending,
  loadingStage,
  interpretResult,
  executionState,
  backendResponse,
  errorMessage,
  aiUnavailableMessage,
  runtimeError,
  websiteStatus,
  isLoadingStatus,
  isDiscovering,
  intelligenceError,
  domState,
  onDiscoverWebsite,
  onRefreshWebsite,
  onInspectDom,
  onExecuteWorkflow,
  onApproveNavigateAndInspect,
  onConfirmSensitiveExecution,
  onRejectConfirmation,
  onCancelExecution,
  onClearExecution,
  auditHistory,
  isLoadingHistory = false,
  onRefreshHistory,
  onIntentInputChange,
  onSubmitIntent,
  onClose,
  onMinimize,
}) => {
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const siteLabel = detection.displayName ?? detection.hostname;
  const canSubmit = !isSending && intentInput.trim().length > 0;

  const handleSelectPrompt = (prompt: string) => {
    if (isSending) {
      return;
    }
    onIntentInputChange(prompt);
    inputRef.current?.focus();
  };

  const handleSubmit = (event?: React.FormEvent) => {
    event?.preventDefault();
    if (isSending) {
      return;
    }
    const trimmed = intentInput.trim();
    if (!trimmed) {
      return;
    }
    onSubmitIntent(trimmed);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSubmit();
    }
  };

  return (
    <section
      role="dialog"
      aria-label="WebIntentOS Assistant"
      data-testid="supported-assistant-panel"
      className="webintentos-panel-enter pointer-events-auto w-[372px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-96px)] flex flex-col rounded-2xl bg-white border border-slate-200/90 shadow-widget overflow-hidden text-slate-900"
    >
      {/* Header */}
      <header className="flex items-center justify-between gap-2 px-4 py-3 bg-gradient-to-r from-slate-50 via-white to-indigo-50/40 border-b border-slate-100">
        <BrandLogo size="sm" subtitle="Intent Navigation" />

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onMinimize}
            aria-label="Minimize panel"
            title="Minimize"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            title="Close"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5">
        {/* Connection Status */}
        <div
          data-testid="connection-status"
          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50/80 border border-emerald-200/70"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
            </span>
            <span className="text-xs font-medium text-emerald-900 truncate">
              Connected to <span className="font-semibold">{siteLabel}</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-white/90 px-2 py-0.5 rounded-full border border-emerald-200/80 shrink-0">
            <CheckCircle2 className="w-3 h-3" />
            Supported
          </span>
        </div>

        {/* Extension Runtime / Context Invalidated Alert (separated from backend errors) */}
        {runtimeError && (
          <div
            role="alert"
            data-testid="runtime-error-alert"
            className="rounded-xl bg-amber-50/90 border border-amber-200 p-3 space-y-2 text-xs text-amber-950"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold">Extension reload required</p>
                <p className="text-amber-900 leading-relaxed">{runtimeError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              Refresh Page
            </button>
          </div>
        )}

        {/* Website Intelligence Section (Phase 3) */}
        <WebsiteIntelligenceSection
          siteLabel={siteLabel}
          websiteStatus={websiteStatus}
          isLoadingStatus={isLoadingStatus}
          isDiscovering={isDiscovering}
          intelligenceError={intelligenceError}
          domState={domState}
          onDiscover={onDiscoverWebsite}
          onRefresh={onRefreshWebsite}
          onInspectDom={onInspectDom}
        />

        {/* Example Suggested Prompts */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
            <span>Suggested prompts</span>
          </div>
          <div className="flex flex-col gap-1.5">
            {buildDynamicSuggestedPrompts(websiteStatus).map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={isSending}
                onClick={() => handleSelectPrompt(prompt)}
                className="text-left text-xs text-slate-700 hover:text-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed bg-slate-50 hover:bg-indigo-50/70 border border-slate-200/80 hover:border-indigo-200 rounded-xl px-3 py-2 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>

        {/* Loading State (Phase 4 Intent & Planning Progression) */}
        {isSending && (
          <div
            role="status"
            data-testid="backend-loading-state"
            className="rounded-xl bg-slate-50 border border-slate-200/90 p-3 flex items-center gap-2.5 text-xs text-slate-700"
          >
            <Loader2 className="w-4 h-4 text-indigo-600 animate-spin shrink-0" />
            <span>
              {loadingStage ?? 'Understanding request and planning workflow...'}
            </span>
          </div>
        )}

        {/* AI Service Unavailable State */}
        {aiUnavailableMessage && !isSending && (
          <div
            role="alert"
            data-testid="ai-unavailable-alert"
            className="rounded-xl bg-amber-50/90 border border-amber-200 p-3 flex items-start gap-2.5 text-xs text-amber-950"
          >
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">AI service unavailable</p>
              <p className="text-amber-900 leading-relaxed">{aiUnavailableMessage}</p>
            </div>
          </div>
        )}

        {/* Backend Error State */}
        {errorMessage && !isSending && (
          <div
            role="alert"
            data-testid="backend-error-alert"
            className="rounded-xl bg-rose-50/80 border border-rose-200 p-3 flex items-start gap-2.5 text-xs text-rose-900"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">Backend request failed</p>
              <p className="text-rose-800 leading-relaxed">{errorMessage}</p>
            </div>
          </div>
        )}

        {/* Phase 4 Validated Workflow Plan */}
        {interpretResult && !isSending && (
          <WorkflowPlanCard
            result={interpretResult}
            isExecuting={
              executionState?.status === 'Running' || executionState?.status === 'Pending'
            }
            onExecuteWorkflow={onExecuteWorkflow}
            onApproveNavigateAndInspect={onApproveNavigateAndInspect}
            onSelectSuggestion={(suggestion) => {
              onIntentInputChange(suggestion);
              inputRef.current?.focus();
            }}
          />
        )}

        {/* Phase 5–6 Browser Execution Progress, Verification, Recovery & Log */}
        {executionState && !isSending && (
          <WorkflowExecutionCard
            execution={executionState}
            onConfirmSensitive={onConfirmSensitiveExecution}
            onRejectConfirmation={onRejectConfirmation}
            onRetry={
              interpretResult?.workflow.status === 'validated' ? onExecuteWorkflow : undefined
            }
            onReinspectDom={onInspectDom}
            onCancel={onCancelExecution}
            onClear={onClearExecution}
          />
        )}

        {/* Phase 6 Audit History (compact D1 log viewer, fetched on demand) */}
        {onRefreshHistory && (
          <div className="pt-1 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-600">
                Execution Audit History
              </span>
              <button
                type="button"
                disabled={isLoadingHistory}
                onClick={onRefreshHistory}
                data-testid="load-audit-history-button"
                className="text-[10px] font-medium text-indigo-700 hover:text-indigo-900 px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50"
              >
                {isLoadingHistory ? 'Loading...' : auditHistory ? 'Refresh History' : 'View History'}
              </button>
            </div>
            {auditHistory && (
              <div
                data-testid="audit-history-list"
                className="max-h-36 overflow-y-auto space-y-1 text-[10px]"
              >
                {auditHistory.length === 0 ? (
                  <p className="text-slate-400 italic">No recorded executions yet.</p>
                ) : (
                  auditHistory.slice(0, 6).map((item) => (
                    <div
                      key={item.executionId}
                      className="rounded-lg bg-slate-50 border border-slate-200/70 px-2 py-1.5 space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-800 truncate">
                          {item.originalRequest ?? item.workflowId}
                        </span>
                        <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700 shrink-0">
                          {item.status}
                        </span>
                      </div>
                      <p className="text-slate-500 truncate">{item.summary ?? item.domain}</p>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {/* Legacy Phase 2 Backend Agent Response (if fallback path used) */}
        {backendResponse && !interpretResult && !isSending && (
          <div
            role="status"
            data-testid="backend-response-card"
            className="rounded-xl bg-indigo-50/70 border border-indigo-200/80 p-3 space-y-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-indigo-950">Backend Response</span>
              <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-white text-indigo-700 border border-indigo-200/80">
                Agent Preview
              </span>
            </div>
            <p className="text-slate-700">
              <span className="font-medium text-slate-900">Your message: </span>
              <span className="italic">"{backendResponse.receivedMessage}"</span>
            </p>
            <p className="text-slate-700 leading-relaxed">{backendResponse.reply}</p>
            <p className="text-[11px] text-slate-500">
              Domain: <span className="font-mono">{backendResponse.domain}</span> · Executed:{' '}
              <span className="font-semibold">
                {backendResponse.executed ? 'Yes' : 'No (Phase 5)'}
              </span>
            </p>
          </div>
        )}

        {/* Phase 4 Status Notice (shown before first intent interpretation) */}
        {!interpretResult &&
          !executionState &&
          !backendResponse &&
          !errorMessage &&
          !aiUnavailableMessage &&
          !isSending && (
            <div
              role="status"
              data-testid="phase-4-notice"
              className="rounded-xl bg-indigo-50/60 border border-indigo-200/70 p-3 flex items-start gap-2.5"
            >
              <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-700 space-y-1">
                <p className="font-semibold text-indigo-950">
                  Phase 4: AI Workflow Planner
                </p>
                <p className="leading-relaxed text-slate-600">{PHASE_4_NOTICE}</p>
              </div>
            </div>
          )}
      </div>

      {/* Natural Language Input Footer */}
      <form
        onSubmit={handleSubmit}
        className="p-3 bg-slate-50/70 border-t border-slate-100 space-y-2"
      >
        <label htmlFor="webintentos-intent-input" className="sr-only">
          Describe what you want to do on {siteLabel}
        </label>
        <div className="relative flex items-end gap-2 rounded-xl bg-white border border-slate-200 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 px-3 py-2 transition-all">
          <textarea
            ref={inputRef}
            id="webintentos-intent-input"
            rows={2}
            value={intentInput}
            disabled={isSending}
            onChange={(event) => onIntentInputChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`Ask WebIntentOS what to do on ${siteLabel}...`}
            className="w-full resize-none bg-transparent text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-60 leading-snug"
          />
          <button
            type="submit"
            disabled={!canSubmit}
            aria-label={isSending ? 'Sending' : 'Send'}
            title={isSending ? 'Sending...' : 'Send'}
            className="shrink-0 inline-flex items-center justify-center gap-1 px-2.5 h-8 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            {isSending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <>
                <span>Send</span>
                <ArrowUp className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
};
