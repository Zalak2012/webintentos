import React from 'react';
import { Clock, Globe, X } from 'lucide-react';
import { UNSUPPORTED_SITE_COPY } from '../config/constants';
import type { WebsiteDetectionResult } from '../types/extension';
import { BrandLogo } from './BrandLogo';

interface UnsupportedSitePanelProps {
  detection: WebsiteDetectionResult;
  onClose: () => void;
}

export const UnsupportedSitePanel: React.FC<UnsupportedSitePanelProps> = ({
  detection,
  onClose,
}) => {
  return (
    <section
      role="dialog"
      aria-label="WebIntentOS Website Status"
      data-testid="unsupported-site-panel"
      className="webintentos-panel-enter pointer-events-auto w-[336px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-96px)] flex flex-col rounded-2xl bg-white border border-slate-200/90 shadow-widget overflow-hidden text-slate-900"
    >
      {/* Header */}
      <header className="flex items-center justify-between gap-2 px-4 py-3 bg-slate-50/80 border-b border-slate-100">
        <BrandLogo size="sm" />

        <button
          type="button"
          onClick={onClose}
          aria-label="Close panel"
          title="Close"
          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
        >
          <X className="w-4 h-4" />
        </button>
      </header>

      {/* Body */}
      <div className="px-5 py-5 flex flex-col items-center text-center space-y-3.5">
        <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-600">
          <Globe className="w-5 h-5" />
        </div>

        <span
          data-testid="coming-soon-badge"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/80"
        >
          <Clock className="w-3 h-3" />
          {UNSUPPORTED_SITE_COPY.statusLabel}
        </span>

        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold text-slate-900">
            {UNSUPPORTED_SITE_COPY.heading}
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            {UNSUPPORTED_SITE_COPY.subheading}
          </p>
        </div>

        {detection.hostname && (
          <p className="text-[11px] text-slate-400 font-mono truncate max-w-full">
            {detection.hostname}
          </p>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full mt-1 inline-flex items-center justify-center px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200/80 border border-slate-200/80 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
        >
          Close
        </button>
      </div>
    </section>
  );
};
