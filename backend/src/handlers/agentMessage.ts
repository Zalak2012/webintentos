import { resolveCanonicalWebsiteDomain } from '../config/env';
import { interpretUserIntent } from '../services/intentInterpreterService';
import type { AgentMessagePayload, RuntimeConfig, WorkerEnv } from '../types';
import { jsonSuccess } from '../utils/response';
import { validateAgentMessageRequest } from '../utils/validation';

export async function handleAgentMessage(
  request: Request,
  env: WorkerEnv,
  config: RuntimeConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const { message, domain } = await validateAgentMessageRequest(request, config);

  // Preserve lightweight Phase 2 response when DB or AI bindings are omitted (e.g., health/smoke tests)
  if (!env.DB || !env.AI) {
    const payload: AgentMessagePayload = {
      status: 'placeholder',
      phase: 2,
      domain,
      receivedMessage: message,
      reply: `Placeholder response from WebIntentOS backend (Phase 2 Foundation). Received your request for ${domain}. AI intent interpretation and browser workflow execution are not active yet and will be added in upcoming phases.`,
      executed: false,
      timestamp: new Date().toISOString(),
    };
    return jsonSuccess(payload, 200, corsHeaders);
  }

  const canonicalDomain = resolveCanonicalWebsiteDomain(domain, config.supportedDomains);
  const interpreted = await interpretUserIntent({
    db: env.DB,
    ai: env.AI,
    config,
    message,
    domain: canonicalDomain,
  });

  const payload: AgentMessagePayload = {
    status: 'active',
    phase: 5,
    domain: canonicalDomain,
    receivedMessage: message,
    reply:
      interpreted.clarification?.question ??
      `${interpreted.workflow.expectedOutcome} (Workflow status: ${interpreted.workflow.status}; use /api/agent/interpret and /api/agent/execute).`,
    executed: false,
    timestamp: new Date().toISOString(),
    interpret: interpreted,
  };

  return jsonSuccess(payload, 200, corsHeaders);
}
