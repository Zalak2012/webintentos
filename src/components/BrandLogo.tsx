import React from 'react';
import { EXTENSION_NAME } from '../config/constants';

interface BrandLogoProps {
  size?: 'sm' | 'md';
  showText?: boolean;
  subtitle?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  showText = true,
  subtitle,
}) => {
  const iconDimensions = size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';
  const titleSize = size === 'sm' ? 'text-sm' : 'text-[15px]';

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <div
        className={`${iconDimensions} shrink-0 rounded-xl bg-gradient-to-br from-indigo-600 via-indigo-500 to-violet-600 flex items-center justify-center shadow-sm ring-1 ring-indigo-500/20`}
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className="w-4 h-4 text-white"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M4.5 5.5L19.5 11.2L12.6 13.7L10.1 20.5L4.5 5.5Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="rgba(255,255,255,0.18)"
          />
          <circle cx="17.5" cy="5.5" r="1.75" fill="currentColor" />
        </svg>
      </div>

      {showText && (
        <div className="flex flex-col min-w-0">
          <span className={`${titleSize} font-semibold tracking-tight text-slate-900 leading-tight truncate`}>
            {EXTENSION_NAME}
          </span>
          {subtitle && (
            <span className="text-[11px] font-medium text-slate-500 leading-tight truncate">
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
