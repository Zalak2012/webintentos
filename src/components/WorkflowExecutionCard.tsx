import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  HelpCircle,
  Loader2,
  Play,
  ScrollText,
  Square,
  XCircle,
} from 'lucide-react';
import type { ExecutionStatus, WorkflowExecutionState } from '../types/extension';

interface WorkflowExecutionCardProps {
  execution: WorkflowExecutionState;
  onConfirmSensitive?: () => void;
  onRejectConfirmation?: () => void;
  onRetry?: () => void;
  onReinspectDom?: () => void;
  onCancel?: () => void;
  onClear?: () => void;
}

const STATUS_META: Record<
  ExecutionStatus,
  { badgeClass: string; containerClass: string }
> = {
  Pending: {
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    containerClass: 'bg-slate-50 border-slate-200',
  },
  Running: {
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    containerClass: 'bg-indigo-50/60 border-indigo-200',
  },
  Completed: {
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    containerClass: 'bg-emerald-50/40 border-emerald-200',
  },
  Failed: {
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    containerClass: 'bg-rose-50/50 border-rose-200',
  },
  'Needs User Input': {
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    containerClass: 'bg-amber-50/50 border-amber-200',
  },
};

function renderStatusIcon(status: ExecutionStatus) {
  switch (status) {
    case 'Running':
      return <Loader2 className="w-3 h-3 animate-spin" />;
    case 'Completed':
      return <CheckCircle2 className="w-3 h-3" />;
    case 'Failed':
      return <XCircle className="w-3 h-3" />;
    case 'Needs User Input':
      return <HelpCircle className="w-3 h-3" />;
    default:
      return <Clock className="w-3 h-3" />;
  }
}

export const WorkflowExecutionCard: React.FC<WorkflowExecutionCardProps> = ({
  execution,
  onConfirmSensitive,
  onRejectConfirmation,
  onRetry,
  onReinspectDom,
  onCancel,
  onClear,
}) => {
  const meta = STATUS_META[execution.status] ?? STATUS_META.Pending;

  return (
    <div
      role="status"
      data-testid="workflow-execution-card"
      className={`rounded-xl border p-3 space-y-2.5 text-xs ${meta.containerClass}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-slate-900 flex items-center gap-1.5">
          <Play className="w-3.5 h-3.5 text-indigo-600" />
          <span>Browser Execution</span>
        </span>

        <div className="flex items-center gap-1.5">
          <span
            data-testid="execution-status-badge"
            className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${meta.badgeClass}`}
          >
            {renderStatusIcon(execution.status)}
            <span>{execution.status}</span>
          </span>

          {execution.status === 'Running' && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              aria-label="Stop execution"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-white text-rose-700 border border-rose-200 hover:bg-rose-50"
            >
              <Square className="w-2.5 h-2.5" />
              Stop
            </button>
          )}

          {execution.status !== 'Running' && execution.status !== 'Pending' && onClear && (
            <button
              type="button"
              onClick={onClear}
              aria-label="Clear execution results"
              className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Summary */}
      {execution.summary && (
        <p data-testid="execution-summary" className="text-[11px] font-medium text-slate-700">
          {execution.summary}
        </p>
      )}

      {/* Confirmation Gate for Sensitive Actions */}
      {execution.status === 'Needs User Input' && execution.confirmationPrompt && (
        <div
          data-testid="execution-confirmation-box"
          className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 space-y-2 text-[11px] text-amber-950"
        >
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
            <p>{execution.confirmationPrompt}</p>
          </div>
          <div className="flex items-center gap-2">
            {onConfirmSensitive && (
              <button
                type="button"
                onClick={onConfirmSensitive}
                data-testid="confirm-sensitive-execution-button"
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors"
              >
                Confirm & Continue
              </button>
            )}
            {(onRejectConfirmation || onClear) && (
              <button
                type="button"
                onClick={onRejectConfirmation ?? onClear}
                data-testid="reject-sensitive-execution-button"
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      )}

      {/* Failure Alert & Recovery Options */}
      {execution.errorMessage && (
        <div
          role="alert"
          data-testid="execution-error-alert"
          className="rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-2 space-y-2 text-[11px] text-rose-900"
        >
          <p>{execution.errorMessage}</p>
          {execution.status === 'Failed' && (onRetry || onReinspectDom) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  data-testid="retry-execution-button"
                  className="px-2 py-1 rounded-md text-[10px] font-semibold bg-rose-600 text-white hover:bg-rose-700 transition-colors"
                >
                  Retry Execution
                </button>
              )}
              {onReinspectDom && (
                <button
                  type="button"
                  onClick={onReinspectDom}
                  data-testid="reinspect-after-failure-button"
                  className="px-2 py-1 rounded-md text-[10px] font-medium bg-white text-rose-800 border border-rose-200 hover:bg-rose-100/60 transition-colors"
                >
                  Re-inspect DOM
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Extracted Visible Page Information & Listings */}
      {execution.extractedResults.length > 0 && (() => {
        const productItems = execution.extractedResults.filter((i) => i.kind === 'product');
        const otherItems = execution.extractedResults.filter((i) => i.kind !== 'product');

        return (
          <div
            data-testid="execution-extracted-results"
            className="rounded-lg bg-white/95 border border-slate-200/80 p-2.5 space-y-2"
          >
            {productItems.length > 0 && (
              <div className="space-y-1.5" data-testid="execution-products-results">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-slate-800">
                    Matching Products ({productItems.length})
                  </p>
                  <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Live DOM Verified
                  </span>
                </div>
                <div className="max-h-56 overflow-y-auto rounded-md border border-slate-200/80">
                  <table
                    data-testid="execution-products-table"
                    className="w-full text-left border-collapse text-[10px]"
                  >
                    <thead className="bg-slate-50 text-slate-600 sticky top-0 border-b border-slate-200">
                      <tr>
                        <th className="py-1.5 px-2 font-semibold">Product</th>
                        <th className="py-1.5 px-2 font-semibold">Price</th>
                        <th className="py-1.5 px-2 font-semibold">Rating</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {productItems.map((item, idx) => (
                        <tr key={`${item.title}-${idx}`} className="bg-white hover:bg-slate-50/70">
                          <td className="py-1.5 px-2 align-top">
                            <div className="flex items-center gap-1 flex-wrap">
                              {item.url ? (
                                <a
                                  href={item.url}
                                  className="font-medium text-slate-800 hover:text-indigo-700 underline decoration-slate-300"
                                >
                                  {item.title}
                                </a>
                              ) : (
                                <span className="font-medium text-slate-800">{item.title}</span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 flex-wrap mt-0.5">
                              {item.category && (
                                <span className="text-[9px] px-1 py-0.2 rounded bg-indigo-50 text-indigo-700">
                                  {item.category}
                                </span>
                              )}
                              <span
                                className={`text-[9px] px-1 rounded ${
                                  item.verifiedInDom !== false
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-amber-50 text-amber-800'
                                }`}
                              >
                                {item.verifiedInDom !== false ? 'Verified' : 'Unverified'}
                              </span>
                            </div>
                          </td>
                          <td className="py-1.5 px-2 align-top whitespace-nowrap">
                            {item.price ? (
                              <span className="font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                {item.price}
                              </span>
                            ) : (
                              <span className="text-[9px] font-medium text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                                Unavailable
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 align-top whitespace-nowrap">
                            {item.rating ? (
                              <span className="font-medium text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                ★ {item.rating}
                              </span>
                            ) : (
                              <span className="text-[9px] font-medium text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                                Unavailable
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {otherItems.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-800">
                  {productItems.length > 0
                    ? `Page & Navigation Context (${otherItems.length})`
                    : `Extracted Page Information (${otherItems.length})`}
                </p>
                <ul className="space-y-1 max-h-44 overflow-y-auto">
                  {otherItems.map((item, idx) => (
                    <li
                      key={`${item.kind}-${item.title}-${idx}`}
                      className="rounded-md bg-slate-50 border border-slate-200/70 px-2 py-1.5 text-[11px] flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[9px] uppercase font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                            {item.kind.replace('_', ' ')}
                          </span>
                          <span className="font-medium text-slate-800 truncate">{item.title}</span>
                          {item.pageType && (
                            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                              {item.pageType}
                            </span>
                          )}
                          {item.verifiedInDom !== undefined && (
                            <span
                              className={`text-[9px] font-semibold px-1.5 py-0.5 rounded ${
                                item.verifiedInDom
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {item.verifiedInDom ? 'DOM verified' : 'D1 discovered'}
                            </span>
                          )}
                        </div>
                        {(item.url || item.subtitle) && (
                          <p className="text-[10px] text-slate-500 font-mono truncate">
                            {item.url ?? item.subtitle}
                          </p>
                        )}
                        {item.source && (
                          <p className="text-[9px] text-slate-400 truncate">Source: {item.source}</p>
                        )}
                      </div>

                      {item.url && (
                        <a
                          href={item.url}
                          aria-label={`Open ${item.title}`}
                          className="text-indigo-600 hover:text-indigo-800 shrink-0"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        );
      })()}

      {/* Recovery Attempts & Verification Summary */}
      {((execution.recoveryAttempts?.length ?? 0) > 0 ||
        (execution.verificationResults?.length ?? 0) > 0) && (
        <div
          data-testid="execution-verification-summary"
          className="flex flex-wrap items-center gap-1.5 text-[10px]"
        >
          {(execution.verificationResults?.length ?? 0) > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
              Verified:{' '}
              {execution.verificationResults!.filter((v) => v.verified).length}/
              {execution.verificationResults!.length}
            </span>
          )}
          {(execution.recoveryAttempts?.length ?? 0) > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium">
              Recovery attempts: {execution.recoveryAttempts!.length}
            </span>
          )}
        </div>
      )}

      {/* Sequential Execution Log */}
      {execution.logs.length > 0 && (
        <div
          data-testid="execution-log-section"
          className="rounded-lg bg-white/90 border border-slate-200/70 p-2.5 space-y-1.5"
        >
          <p className="text-[11px] font-semibold text-slate-700 flex items-center gap-1">
            <ScrollText className="w-3.5 h-3.5 text-indigo-600" />
            <span>Execution Log ({execution.logs.length})</span>
          </p>
          <ol data-testid="execution-log-list" className="space-y-1 max-h-36 overflow-y-auto">
            {execution.logs.map((entry, idx) => (
              <li
                key={`${entry.stepNumber}-${idx}`}
                className="text-[10px] text-slate-700 border-l-2 border-slate-200 pl-2 py-0.5 space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {entry.stepNumber > 0 ? `Step ${entry.stepNumber} · ` : ''}
                    {entry.action.replace(/_/g, ' ')}
                  </span>
                  <span className="font-mono text-[9px] text-slate-500">{entry.status}</span>
                </div>
                <p className="text-slate-600">{entry.result}</p>
                {entry.failureReason && (
                  <p className="text-rose-700 font-medium">{entry.failureReason}</p>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
};
