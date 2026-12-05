import { interpretUserIntent } from '../services/intentInterpreterService';
import type { RuntimeConfig, WorkerEnv } from '../types';
import { HttpError, jsonSuccess } from '../utils/response';
import { validateAgentInterpretRequest } from '../utils/validation';

export async function handleAgentInterpret(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  if (!env.DB) {
    throw new HttpError(
      503,
      'D1_NOT_CONFIGURED',
      'Cloudflare D1 database binding "DB" is not configured.',
    );
  }

  const { message, domain, currentUrl } = await validateAgentInterpretRequest(
    request,
    config,
  );

  const payload = await interpretUserIntent({
    db: env.DB,
    ai: env.AI,
    config,
    message,
    domain,
    currentUrl,
  });

  return jsonSuccess(payload, 200, corsHeaders);
}
