import type { ExtensionSettings } from '../types/extension';

export const EXTENSION_NAME = 'WebIntentOS';
export const EXTENSION_TAGLINE = 'Intent-Based Navigation';

/** Unique DOM host element ID used to prevent duplicate widget injection. */
export const ROOT_HOST_ID = 'webintentos-extension-root';
export const MOUNTED_ATTRIBUTE = 'data-webintentos-mounted';

export const STORAGE_KEY_SETTINGS = 'webintentos_settings';
export const STORAGE_KEY_EXECUTION = 'webintentos_execution_state';
export const STORAGE_KEY_PENDING_INSPECT = 'webintentos_pending_inspect';

export const DEFAULT_API_BASE_URL = 'http://127.0.0.1:8787';
export const BACKEND_REQUEST_TIMEOUT_MS = 10_000;
export const AI_INTERPRET_TIMEOUT_MS = 48_000;

export const DEFAULT_SETTINGS: ExtensionSettings = {
  isPanelOpen: false,
  isMinimized: false,
};

export const EXAMPLE_PROMPTS: readonly string[] = [
  'Find pagination test pages.',
  'Search for HTTP & Networking test pages.',
  'Navigate to form testing pages.',
  'Browse ecommerce product categories.',
] as const;

export const PHASE_4_NOTICE =
  'AI Intent Interpreter, Workflow Planner & Browser Execution (Phases 4–5) are active. Workflows are grounded in discovered site pages, metadata, and live DOM inspection before execution.';

export const UNSUPPORTED_SITE_COPY = {
  heading: 'This website is not supported yet.',
  subheading: "We're working on bringing WebIntentOS here soon!",
  statusLabel: 'Coming Soon',
} as const;
