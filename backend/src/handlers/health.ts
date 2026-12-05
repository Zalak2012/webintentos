import type { HealthPayload, RuntimeConfig, WorkerEnv } from '../types';
import { jsonSuccess } from '../utils/response';

export function handleHealth(
  config: RuntimeConfig,
  corsHeaders: Headers,
  env: WorkerEnv = {},
): Response {
  const payload: HealthPayload = {
    status: 'ok',
    service: 'webintentos-backend',
    version: config.appVersion,
    environment: config.appEnv,
    d1Configured: Boolean(env.DB),
    aiConfigured: Boolean(env.AI),
    timestamp: new Date().toISOString(),
  };

  return jsonSuccess(payload, 200, corsHeaders);
}
