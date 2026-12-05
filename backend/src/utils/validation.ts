import type {
  AgentInterpretRequest,
  AgentMessageRequest,
  RuntimeConfig,
} from '../types';
import { resolveCanonicalWebsiteDomain } from '../config/env';
import { HttpError } from './response';
import { validateCrawlUrl } from './urlSecurity';

const MAX_BODY_BYTES = 16 * 1024;
const MAX_MESSAGE_LENGTH = 2000;
const HOSTNAME_REGEX = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

export function normalizeDomain(rawDomain: string): string {
  return rawDomain.trim().toLowerCase().replace(/\.+$/, '');
}

async function parseValidatedJsonObject(
  request: Request,
): Promise<Record<string, unknown>> {
  const contentType = request.headers.get('Content-Type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new HttpError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Content-Type must be application/json.',
    );
  }

  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    throw new HttpError(
      413,
      'PAYLOAD_TOO_LARGE',
      `Request body must not exceed ${MAX_BODY_BYTES} bytes.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }

  return parsed as Record<string, unknown>;
}

function validateMessageAndDomain(
  candidate: Record<string, unknown>,
  config: RuntimeConfig,
): AgentMessageRequest {
  if (typeof candidate.message !== 'string') {
    throw new HttpError(400, 'INVALID_MESSAGE', 'Field "message" must be a string.');
  }

  const message = candidate.message.trim();
  if (!message) {
    throw new HttpError(400, 'EMPTY_MESSAGE', 'Field "message" cannot be empty.');
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new HttpError(
      400,
      'MESSAGE_TOO_LONG',
      `Field "message" must not exceed ${MAX_MESSAGE_LENGTH} characters.`,
    );
  }

  if (typeof candidate.domain !== 'string') {
    throw new HttpError(400, 'INVALID_DOMAIN', 'Field "domain" must be a string.');
  }

  const domain = normalizeDomain(candidate.domain);
  if (!domain || !HOSTNAME_REGEX.test(domain)) {
    throw new HttpError(
      400,
      'INVALID_DOMAIN',
      'Field "domain" must be a valid hostname.',
    );
  }

  if (!config.supportedDomains.includes(domain)) {
    throw new HttpError(
      403,
      'UNSUPPORTED_DOMAIN',
      `Domain "${domain}" is not supported by WebIntentOS.`,
    );
  }

  return { message, domain };
}

export async function validateAgentMessageRequest(
  request: Request,
  config: RuntimeConfig,
): Promise<AgentMessageRequest> {
  const candidate = await parseValidatedJsonObject(request);
  return validateMessageAndDomain(candidate, config);
}

export async function validateAgentInterpretRequest(
  request: Request,
  config: RuntimeConfig,
): Promise<AgentInterpretRequest> {
  const candidate = await parseValidatedJsonObject(request);
  const { message, domain } = validateMessageAndDomain(candidate, config);
  const canonicalDomain = resolveCanonicalWebsiteDomain(domain, config.supportedDomains);

  let currentUrl: string | undefined;
  if (candidate.currentUrl !== undefined && candidate.currentUrl !== null) {
    if (typeof candidate.currentUrl !== 'string') {
      throw new HttpError(400, 'INVALID_URL', 'Field "currentUrl" must be a string.');
    }
    const trimmedUrl = candidate.currentUrl.trim();
    if (trimmedUrl) {
      const validated = validateCrawlUrl(trimmedUrl, config.supportedDomains);
      const urlDomain = resolveCanonicalWebsiteDomain(
        validated.hostname,
        config.supportedDomains,
      );
      if (urlDomain !== canonicalDomain) {
        throw new HttpError(
          403,
          'URL_DOMAIN_MISMATCH',
          'Field "currentUrl" must belong to the requested domain.',
        );
      }
      currentUrl = `https://${urlDomain}${validated.path}`;
    }
  }

  return {
    message,
    domain: canonicalDomain,
    currentUrl,
  };
}
