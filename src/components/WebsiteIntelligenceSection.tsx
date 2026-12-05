import React from 'react';
import {
  AlertCircle,
  Database,
  Eye,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { WebsiteStatusData } from '../types/extension';

export interface DomInspectionUiState {
  status: 'idle' | 'inspecting' | 'synced' | 'error';
  elementsCount: number | null;
  error: string | null;
}

interface WebsiteIntelligenceSectionProps {
  siteLabel: string;
  websiteStatus: WebsiteStatusData | null;
  isLoadingStatus: boolean;
  isDiscovering: boolean;
  intelligenceError: string | null;
  domState: DomInspectionUiState;
  onDiscover: () => void;
  onRefresh: () => void;
  onInspectDom: () => void;
}

function formatCrawlTime(iso: string | null): string {
  if (!iso) {
    return 'Never';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatCategoryLabel(category: string): string {
  return category.replace(/_/g, ' ');
}

export const WebsiteIntelligenceSection: React.FC<WebsiteIntelligenceSectionProps> = ({
  siteLabel,
  websiteStatus,
  isLoadingStatus,
  isDiscovering,
  intelligenceError,
  domState,
  onDiscover,
  onRefresh,
  onInspectDom,
}) => {
  const isBusy = isLoadingStatus || isDiscovering;
  const discoveryCompleted = Boolean(websiteStatus?.discoveryCompleted);

  const discoveryStatusLabel = isDiscovering
    ? 'Discovering...'
    : isLoadingStatus
      ? 'Checking...'
      : !websiteStatus || !discoveryCompleted
        ? 'Not discovered'
        : websiteStatus.cacheStatus === 'valid'
          ? 'Cached (Valid)'
          : websiteStatus.cacheStatus === 'expired'
            ? 'Cache Expired'
            : 'Discovered';

  const domStatusLabel =
    domState.status === 'inspecting'
      ? 'Inspecting...'
      : domState.status === 'synced' && domState.elementsCount !== null
        ? `Synced (${domState.elementsCount} elements)`
        : domState.status === 'error'
          ? 'Inspection failed'
          : websiteStatus && websiteStatus.elementsCount > 0
            ? `Stored (${websiteStatus.elementsCount} elements)`
            : 'Not inspected';

  return (
    <div
      data-testid="website-intelligence-section"
      className="rounded-xl bg-slate-50/90 border border-slate-200/80 p-3 space-y-2.5 text-xs"
    >
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-slate-700">
            <Database className="w-3.5 h-3.5 text-indigo-600" />
            <span>Website Intelligence</span>
          </div>
          <span
            data-testid="discovery-status-badge"
            className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white border border-slate-200/80 text-slate-600"
          >
            {discoveryStatusLabel}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={isBusy}
            onClick={onDiscover}
            aria-label="Discover website"
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 disabled:opacity-50 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            {isDiscovering ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Search className="w-3 h-3" />
            )}
            <span>Discover</span>
          </button>

          <button
            type="button"
            disabled={domState.status === 'inspecting'}
            onClick={onInspectDom}
            aria-label="Inspect page DOM"
            title="Inspect current page elements"
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium text-slate-700 hover:text-indigo-700 bg-white hover:bg-indigo-50/70 border border-slate-200 disabled:opacity-50 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            <Eye className="w-3 h-3" />
            <span>Inspect</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onRefresh}
            aria-label="Refresh discovery"
            title="Force refresh website cache"
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium text-slate-700 hover:text-indigo-700 bg-white hover:bg-indigo-50/70 border border-slate-200 disabled:opacity-50 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            {isDiscovering ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <RefreshCw className="w-3 h-3" />
            )}
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Metadata Grid */}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
        <div>
          <dt className="text-slate-400">Website</dt>
          <dd className="font-medium text-slate-800 truncate">{siteLabel}</dd>
        </div>
        <div>
          <dt className="text-slate-400">Discovery</dt>
          <dd
            data-testid="discovery-status-label"
            className="font-medium text-slate-800 truncate"
          >
            {discoveryStatusLabel}
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">Discovered Pages</dt>
          <dd
            data-testid="discovered-pages-count"
            className="font-semibold text-slate-900"
          >
            {websiteStatus ? websiteStatus.totalPages : '—'}
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">Last Crawl</dt>
          <dd data-testid="last-crawl-timestamp" className="font-medium text-slate-700">
            {formatCrawlTime(websiteStatus?.lastCrawledAt ?? null)}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="text-slate-400">DOM Inspection</dt>
          <dd data-testid="dom-inspection-status" className="font-medium text-slate-700">
            {domStatusLabel}
          </dd>
        </div>
      </dl>

      {/* Empty State */}
      {!isBusy && !intelligenceError && websiteStatus && !discoveryCompleted && (
        <p data-testid="intelligence-empty-state" className="text-[11px] text-slate-500">
          Run <span className="font-semibold text-slate-700">Discover</span> to map{' '}
          {siteLabel} pages and cache metadata in D1.
        </p>
      )}

      {/* Categories Breakdown */}
      {websiteStatus && websiteStatus.categories.length > 0 && (
        <div data-testid="page-categories-list" className="flex flex-wrap gap-1 pt-0.5">
          {websiteStatus.categories.slice(0, 6).map((item) => (
            <span
              key={item.category}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200/80 text-[10px] font-medium text-slate-700 capitalize"
            >
              <span>{formatCategoryLabel(item.category)}</span>
              <span className="text-indigo-600 font-semibold">{item.count}</span>
            </span>
          ))}
        </div>
      )}

      {/* Error State */}
      {(intelligenceError || domState.error) && (
        <div
          role="alert"
          data-testid="intelligence-error-alert"
          className="flex items-start gap-1.5 rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1.5 text-[11px] text-rose-800"
        >
          <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
          <span>{intelligenceError ?? domState.error}</span>
        </div>
      )}
    </div>
  );
};
