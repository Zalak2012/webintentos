import React from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Compass,
  HelpCircle,
  ListChecks,
  Play,
  ShieldCheck,
} from 'lucide-react';
import type {
  AgentInterpretPayload,
  ClarificationActionRequired,
  WorkflowStatus,
} from '../types/extension';

interface WorkflowPlanCardProps {
  result: AgentInterpretPayload;
  isExecuting?: boolean;
  onExecuteWorkflow?: () => void;
  onApproveNavigateAndInspect?: (action: ClarificationActionRequired) => void;
  onSelectSuggestion?: (suggestion: string) => void;
}

const STATUS_META: Record<
  WorkflowStatus,
  {
    label: string;
    badgeClass: string;
    cardClass: string;
  }
> = {
  validated: {
    label: 'Workflow validated',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    cardClass: 'bg-indigo-50/50 border-indigo-200/80',
  },
  clarification_required: {
    label: 'Clarification required',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    cardClass: 'bg-amber-50/50 border-amber-200/80',
  },
  unsupported: {
    label: 'Unsupported request',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    cardClass: 'bg-slate-50 border-slate-200',
  },
  rejected: {
    label: 'Workflow rejected',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    cardClass: 'bg-rose-50/60 border-rose-200',
  },
  planned: {
    label: 'Workflow planned',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    cardClass: 'bg-indigo-50/50 border-indigo-200/80',
  },
};

function formatIntentLabel(intent: string): string {
  return intent.replace(/_/g, ' ');
}

export const WorkflowPlanCard: React.FC<WorkflowPlanCardProps> = ({
  result,
  isExecuting = false,
  onExecuteWorkflow,
  onApproveNavigateAndInspect,
  onSelectSuggestion,
}) => {
  const { intent, workflow, validation, clarification } = result;
  const meta = STATUS_META[workflow.status] ?? STATUS_META.planned;

  const hasPrice =
    intent.priceConstraints &&
    (intent.priceConstraints.minPrice != null || intent.priceConstraints.maxPrice != null);

  return (
    <div
      role="status"
      data-testid="workflow-plan-card"
      className={`rounded-xl border p-3 space-y-2.5 text-xs ${meta.cardClass}`}
    >
      {/* Header & Validation Status Badge */}
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-slate-900 flex items-center gap-1.5">
          <ListChecks className="w-3.5 h-3.5 text-indigo-600" />
          <span>Workflow Plan</span>
        </span>
        <span
          data-testid="workflow-status-badge"
          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${meta.badgeClass}`}
        >
          {workflow.status === 'validated' && <CheckCircle2 className="w-3 h-3" />}
          {workflow.status === 'clarification_required' && (
            <HelpCircle className="w-3 h-3" />
          )}
          {workflow.status === 'unsupported' && <AlertTriangle className="w-3 h-3" />}
          {workflow.status === 'rejected' && <Ban className="w-3 h-3" />}
          <span>{meta.label}</span>
        </span>
      </div>

      {/* Detected Intent & Grounded Target Page */}
      <div className="rounded-lg bg-white/90 border border-slate-200/70 p-2.5 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">Detected Intent</span>
          <span
            data-testid="detected-intent-label"
            className="font-semibold text-indigo-800 capitalize"
          >
            {formatIntentLabel(intent.category)}
          </span>
        </div>

        {(workflow.targetPage.path || workflow.targetPage.url || workflow.targetPage.pageType) && (
          <div className="flex items-start justify-between gap-2 text-[11px]">
            <span className="text-slate-500 shrink-0 flex items-center gap-1">
              <Compass className="w-3 h-3 text-slate-400" />
              Target
            </span>
            <span
              data-testid="workflow-target-page"
              className="font-mono text-[10px] text-slate-700 text-right break-all"
            >
              {workflow.targetPage.path ?? workflow.targetPage.url ?? workflow.targetPage.pageType}
            </span>
          </div>
        )}

        {/* Entities & Constraints */}
        <div
          data-testid="extracted-entities-section"
          className="flex flex-wrap gap-1 pt-0.5"
        >
          {intent.searchQuery && (
            <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[10px]">
              Query: {intent.searchQuery}
            </span>
          )}
          {intent.entities.map((entity) => (
            <span
              key={entity}
              className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px]"
            >
              {entity}
            </span>
          ))}
          {hasPrice && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px]">
              {intent.priceConstraints?.minPrice != null
                ? `Min ${intent.priceConstraints.minPrice}`
                : ''}
              {intent.priceConstraints?.minPrice != null &&
                intent.priceConstraints?.maxPrice != null
                ? ' · '
                : ''}
              {intent.priceConstraints?.maxPrice != null
                ? `Max ${intent.priceConstraints.maxPrice}`
                : ''}
              {intent.priceConstraints?.currency
                ? ` ${intent.priceConstraints.currency}`
                : ''}
            </span>
          )}
          {intent.filters.map((filter, idx) => (
            <span
              key={`${filter.field}-${idx}`}
              className="px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200 text-[10px]"
            >
              {filter.field} {(filter.operator ?? 'equals').replace(/_/g, ' ')} {String(filter.value)}
            </span>
          ))}
          {intent.sorting && (
            <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px]">
              Sort: {intent.sorting.field} ({intent.sorting.order})
            </span>
          )}
        </div>
      </div>

      {/* Clarification Question */}
      {clarification && (
        <div
          data-testid="clarification-prompt-box"
          className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 space-y-1.5 text-[11px] text-amber-950"
        >
          <p className="font-semibold">Clarification needed</p>
          <p>{clarification.question}</p>
          {clarification.actionRequired?.type === 'navigate_and_inspect' &&
            onApproveNavigateAndInspect && (
              <div className="space-y-1.5 pt-0.5">
                <p className="text-[10px] font-mono text-amber-900 break-all">
                  Target: {clarification.actionRequired.targetUrl}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    onApproveNavigateAndInspect(clarification.actionRequired!)
                  }
                  data-testid="approve-inspect-button"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold transition-colors"
                >
                  Navigate & Inspect Page
                </button>
              </div>
            )}
          {!clarification.actionRequired &&
            clarification.suggestions &&
            clarification.suggestions.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {clarification.suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => onSelectSuggestion?.(suggestion)}
                    className="px-2 py-0.5 rounded-md bg-white hover:bg-amber-100 border border-amber-300 text-[10px] font-medium text-amber-900 transition-colors"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
        </div>
      )}

      {/* Proposed Workflow Steps */}
      {workflow.requiredActions.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-slate-700">
            Proposed Workflow Steps
          </p>
          <ol data-testid="workflow-steps-list" className="space-y-1">
            {workflow.requiredActions.map((step) => (
              <li
                key={step.stepNumber}
                className="rounded-lg bg-white/95 border border-slate-200/80 px-2.5 py-2 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">
                    {step.stepNumber}. {step.action.replace(/_/g, ' ')}
                  </span>
                  {step.selector && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 truncate max-w-[160px]">
                      {step.selector}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 leading-snug">{step.description}</p>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Validation Result & Grounding Details */}
      <div
        data-testid="workflow-validation-summary"
        className="rounded-lg bg-white/80 border border-slate-200/70 px-2.5 py-2 space-y-1 text-[11px]"
      >
        <div className="flex items-center justify-between gap-2 text-slate-700">
          <span className="flex items-center gap-1 font-medium">
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
            Validation & Grounding
          </span>
          <span className="text-[10px] text-slate-500">
            {validation.groundedPages.length} page(s) · {validation.groundedSelectors.length} selector(s)
          </span>
        </div>
        {validation.reasons.length > 0 && (
          <ul className="list-disc pl-4 space-y-0.5 text-[10px] text-slate-600">
            {validation.reasons.slice(0, 3).map((reason, idx) => (
              <li key={idx}>{reason}</li>
            ))}
          </ul>
        )}
      </div>

      {/* Phase 5 Execution Trigger / Status Banner */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <p
          data-testid="phase-5-execution-notice"
          className="text-[10px] font-medium text-slate-600"
        >
          {workflow.status === 'validated'
            ? 'Ready for execution in Phase 5.'
            : 'Workflow cannot execute until validated.'}
        </p>

        {workflow.status === 'validated' && onExecuteWorkflow && (
          <button
            type="button"
            disabled={isExecuting}
            onClick={onExecuteWorkflow}
            data-testid="execute-workflow-button"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            <Play className="w-3 h-3" />
            <span>{isExecuting ? 'Running...' : 'Execute Workflow'}</span>
          </button>
        )}
      </div>
    </div>
  );
};
