import { evaluateCors } from './config/cors';
import { resolveConfig } from './config/env';
import {
  handleAgentExecute,
  handleAgentExecuteLog,
  handleAgentExecutionsList,
} from './handlers/agentExecute';
import { handleAgentInterpret } from './handlers/agentInterpret';
import { handleAgentMessage } from './handlers/agentMessage';
import { handleHealth } from './handlers/health';
import {
  handleWebsiteDiscover,
  handleWebsiteInspect,
  handleWebsitePageDetail,
  handleWebsitePages,
  handleWebsiteRefresh,
  handleWebsiteStatus,
  handleWebsiteStructure,
} from './handlers/website';
import type { WorkerEnv } from './types';
import { HttpError, jsonError } from './utils/response';

export async function routeRequest(
  request: Request,
  env: WorkerEnv = {},
): Promise<Response> {
  const config = resolveConfig(env);
  const cors = evaluateCors(request, config);

  if (!cors.allowed) {
    return jsonError(
      'CORS_ORIGIN_FORBIDDEN',
      'Origin is not permitted to access this API.',
      403,
      cors.headers,
    );
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: cors.headers,
    });
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  try {
    if (pathname === '/api/health') {
      if (request.method !== 'GET') {
        return jsonError('METHOD_NOT_ALLOWED', 'Use GET for /api/health.', 405, cors.headers);
      }
      return handleHealth(config, cors.headers, env);
    }

    if (pathname === '/api/agent/message') {
      if (request.method !== 'POST') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use POST for /api/agent/message.',
          405,
          cors.headers,
        );
      }
      return await handleAgentMessage(request, env, config, cors.headers);
    }

    if (pathname === '/api/agent/interpret') {
      if (request.method !== 'POST') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use POST for /api/agent/interpret.',
          405,
          cors.headers,
        );
      }
      return await handleAgentInterpret(request, env, config, cors.headers);
    }

    if (pathname === '/api/agent/execute') {
      if (request.method !== 'POST') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use POST for /api/agent/execute.',
          405,
          cors.headers,
        );
      }
      return await handleAgentExecute(request, env, config, cors.headers);
    }

    if (pathname === '/api/agent/execute/log') {
      if (request.method !== 'POST') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use POST for /api/agent/execute/log.',
          405,
          cors.headers,
        );
      }
      return await handleAgentExecuteLog(request, env, config, cors.headers);
    }

    if (pathname === '/api/agent/executions') {
      if (request.method !== 'GET') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use GET for /api/agent/executions.',
          405,
          cors.headers,
        );
      }
      return await handleAgentExecutionsList(request, env, config, cors.headers);
    }

    if (pathname === '/api/website/status') {
      if (request.method !== 'GET') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use GET for /api/website/status.',
          405,
          cors.headers,
        );
      }
      return await handleWebsiteStatus(request, env, config, cors.headers);
    }

    if (pathname === '/api/website/discover') {
      if (request.method !== 'POST') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use POST for /api/website/discover.',
          405,
          cors.headers,
        );
      }
      return await handleWebsiteDiscover(request, env, config, cors.headers);
    }

    if (pathname === '/api/website/refresh') {
      if (request.method !== 'POST') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use POST for /api/website/refresh.',
          405,
          cors.headers,
        );
      }
      return await handleWebsiteRefresh(request, env, config, cors.headers);
    }

    if (pathname === '/api/website/pages') {
      if (request.method !== 'GET') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use GET for /api/website/pages.',
          405,
          cors.headers,
        );
      }
      return await handleWebsitePages(request, env, config, cors.headers);
    }

    if (pathname.startsWith('/api/website/pages/')) {
      if (request.method !== 'GET') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use GET for /api/website/pages/:id.',
          405,
          cors.headers,
        );
      }
      const pageId = pathname.slice('/api/website/pages/'.length);
      return await handleWebsitePageDetail(pageId, env, cors.headers);
    }

    if (pathname === '/api/website/structure') {
      if (request.method !== 'GET') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use GET for /api/website/structure.',
          405,
          cors.headers,
        );
      }
      return await handleWebsiteStructure(request, env, config, cors.headers);
    }

    if (pathname === '/api/website/inspect') {
      if (request.method !== 'POST') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Use POST for /api/website/inspect.',
          405,
          cors.headers,
        );
      }
      return await handleWebsiteInspect(request, env, config, cors.headers);
    }

    return jsonError(
      'NOT_FOUND',
      `Route ${request.method} ${pathname} not found.`,
      404,
      cors.headers,
    );
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonError(
        error.code,
        error.message,
        error.status,
        cors.headers,
        error.details,
      );
    }

    console.error('[WebIntentOS Backend] Unexpected error:', error);
    return jsonError(
      'INTERNAL_ERROR',
      'An unexpected backend error occurred.',
      500,
      cors.headers,
    );
  }
}
