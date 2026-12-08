import { describe, expect, it } from 'vitest';
import {
  createWorkflowExecutionRecord,
  getWorkflowExecutionById,
  replacePageElements,
  upsertDiscoveredPages,
  upsertWebsite,
} from '../db/websiteRepository';
import { routeRequest } from '../router';
import type { WorkerEnv, WorkflowPlan } from '../types';
import { createTestD1Database } from './d1TestAdapter';

async function seedPhase5TestSite(db: D1Database): Promise<void> {
  const now = '2026-12-06T12:00:00.000Z';
  const website = await upsertWebsite(
    db,
    'testingurl.dev',
    'https://testingurl.dev/sitemap.xml',
    now,
  );

  await upsertDiscoveredPages(
    db,
    website.id,
    [
      {
        url: 'https://testingurl.dev/',
        path: '/',
        title: 'TestingURL.dev',
        description: 'Developer sandbox.',
        canonicalUrl: 'https://testingurl.dev/',
        h1: 'TestingURL.dev',
        pageType: 'homepage',
        classificationConfidence: 0.98,
        classificationReason: 'Root path /',
        httpStatus: 200,
        metadataStatus: 'extracted',
        metadataError: null,
        sourceSitemap: 'https://testingurl.dev/sitemap.xml',
        lastModified: null,
        lastCrawledAt: now,
      },
      {
        url: 'https://testingurl.dev/scraping/pagination/page/1',
        path: '/scraping/pagination/page/1',
        title: 'Pagination · page 1 · TestingURL.dev',
        description: 'Pagination test page 1.',
        canonicalUrl: 'https://testingurl.dev/scraping/pagination/page/1',
        h1: 'Pagination · page 1',
        pageType: 'pagination_page',
        classificationConfidence: 0.95,
        classificationReason: 'Pagination path',
        httpStatus: 200,
        metadataStatus: 'extracted',
        metadataError: null,
        sourceSitemap: 'https://testingurl.dev/sitemap.xml',
        lastModified: null,
        lastCrawledAt: now,
      },
      {
        url: 'https://testingurl.dev/scraping/forms/post',
        path: '/scraping/forms/post',
        title: 'POST Form · TestingURL.dev',
        description: 'Form test page.',
        canonicalUrl: 'https://testingurl.dev/scraping/forms/post',
        h1: 'POST Form',
        pageType: 'form_page',
        classificationConfidence: 0.95,
        classificationReason: 'Form path',
        httpStatus: 200,
        metadataStatus: 'extracted',
        metadataError: null,
        sourceSitemap: 'https://testingurl.dev/sitemap.xml',
        lastModified: null,
        lastCrawledAt: now,
      },
    ],
    now,
  );

  const page1 = await db
    .prepare('SELECT id FROM pages WHERE url = ?')
    .bind('https://testingurl.dev/scraping/pagination/page/1')
    .first<{ id: number }>();

  if (page1) {
    await replacePageElements(
      db,
      page1.id,
      [
        {
          elementType: 'link',
          accessibleName: 'Next page',
          text: 'Next',
          selector: 'a[href="/scraping/pagination/page/2"]',
          attributesJson: JSON.stringify({ href: '/scraping/pagination/page/2', rel: 'next' }),
          isVisible: true,
          isDisabled: false,
        },
      ],
      now,
    );
  }

  const formPage = await db
    .prepare('SELECT id FROM pages WHERE url = ?')
    .bind('https://testingurl.dev/scraping/forms/post')
    .first<{ id: number }>();

  if (formPage) {
    await replacePageElements(
      db,
      formPage.id,
      [
        {
          elementType: 'button',
          accessibleName: 'Submit form',
          text: 'Submit',
          selector: 'button[type="submit"]',
          attributesJson: JSON.stringify({ type: 'submit' }),
          isVisible: true,
          isDisabled: false,
        },
      ],
      now,
    );
  }
}

function makeExecuteRequest(path: string, body: unknown): Request {
  return new Request(`https://worker.local${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
    },
    body: JSON.stringify(body),
  });
}

describe('Phase 5: Backend Workflow Execution Authorization & D1 Logging', () => {
  it('authorizes validated grounded pagination workflow, creates D1 Pending record, and persists execution logs', async () => {
    const db = createTestD1Database();
    await seedPhase5TestSite(db);
    const env: WorkerEnv = { DB: db, APP_ENV: 'development' };

    const validWorkflow: WorkflowPlan = {
      workflowId: 'wf_pagination_1',
      intent: 'navigate_page',
      targetWebsite: 'testingurl.dev',
      targetPage: {
        url: 'https://testingurl.dev/scraping/pagination/page/1',
        path: '/scraping/pagination/page/1',
        pageType: 'pagination_page',
        title: 'Pagination · page 1 · TestingURL.dev',
      },
      entities: ['pagination'],
      constraints: { price: null, filters: [], sorting: null },
      requiredActions: [
        {
          stepNumber: 1,
          action: 'navigate',
          targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageType: 'pagination_page',
          selector: null,
          description: 'Navigate to pagination page 1.',
          parameters: {},
        },
        {
          stepNumber: 2,
          action: 'click',
          targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageType: 'pagination_page',
          selector: 'a[href="/scraping/pagination/page/2"]',
          description: 'Follow Next pagination link.',
          parameters: {},
        },
        {
          stepNumber: 3,
          action: 'extract_data',
          targetUrl: null,
          targetPageType: 'pagination_page',
          selector: null,
          description: 'Extract visible pagination entries.',
          parameters: {},
        },
      ],
      expectedOutcome: 'Open pagination page and extract visible items.',
      status: 'validated',
      clarificationRequired: null,
      readyForExecutionPhase: 5,
      executed: false,
    };

    const execRes = await routeRequest(
      makeExecuteRequest('/api/agent/execute', {
        workflow: validWorkflow,
        domain: 'testingurl.dev',
        currentUrl: 'https://testingurl.dev/',
      }),
      env,
    );

    expect(execRes.status).toBe(200);
    const execBody = (await execRes.json()) as {
      ok: boolean;
      data: {
        executionId: string;
        status: string;
        requiresConfirmation: boolean;
        allowedUrls: string[];
        allowedSelectors: string[];
        discoveredPages: Array<{ url: string; pageType: string; source: string }>;
      };
    };
    expect(execBody.ok).toBe(true);
    expect(execBody.data.status).toBe('Pending');
    expect(execBody.data.requiresConfirmation).toBe(false);
    expect(execBody.data.allowedUrls).toContain(
      'https://testingurl.dev/scraping/pagination/page/1',
    );
    expect(execBody.data.allowedSelectors).toContain(
      'a[href="/scraping/pagination/page/2"]',
    );
    expect(
      execBody.data.discoveredPages.some(
        (p) =>
          p.url === 'https://testingurl.dev/scraping/pagination/page/1' &&
          p.pageType === 'pagination_page' &&
          Boolean(p.source),
      ),
    ).toBe(true);

    const pendingRecord = await getWorkflowExecutionById(db, execBody.data.executionId);
    expect(pendingRecord).not.toBeNull();
    expect(pendingRecord?.status).toBe('Pending');

    // Report completed execution log back to D1
    const logRes = await routeRequest(
      makeExecuteRequest('/api/agent/execute/log', {
        executionId: execBody.data.executionId,
        domain: 'testingurl.dev',
        status: 'Completed',
        summary: 'Completed 3 step(s).',
        logs: [
          {
            stepNumber: 1,
            action: 'navigate',
            status: 'Completed',
            targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
            result: 'Verified arrival.',
            timestamp: '2026-12-06T12:00:01.000Z',
          },
        ],
        extractedResults: [{ kind: 'page_info', title: 'Pagination · page 1' }],
      }),
      env,
    );

    expect(logRes.status).toBe(200);
    const completedRecord = await getWorkflowExecutionById(db, execBody.data.executionId);
    expect(completedRecord?.status).toBe('Completed');
    expect(completedRecord?.log_json).toContain('Verified arrival.');
    expect(completedRecord?.extracted_data_json).toContain('Pagination · page 1');
  });

  it('blocks unsupported domains, rejects ungrounded selectors, and requires confirmation for sensitive form submissions', async () => {
    const db = createTestD1Database();
    await seedPhase5TestSite(db);
    const env: WorkerEnv = { DB: db, APP_ENV: 'development' };

    // 1. Unsupported domain
    const domainRes = await routeRequest(
      makeExecuteRequest('/api/agent/execute', {
        workflow: { workflowId: 'wf_1', requiredActions: [] },
        domain: 'www.google.com',
      }),
      env,
    );
    expect(domainRes.status).toBe(403);

    // 2. Ungrounded selector rejected server-side
    const ungroundedRes = await routeRequest(
      makeExecuteRequest('/api/agent/execute', {
        workflow: {
          workflowId: 'wf_bad_sel',
          intent: 'navigate_page',
          targetWebsite: 'testingurl.dev',
          targetPage: {
            url: 'https://testingurl.dev/scraping/pagination/page/1',
            path: '/scraping/pagination/page/1',
            pageType: 'pagination_page',
            title: 'Pagination',
          },
          entities: [],
          constraints: { price: null, filters: [], sorting: null },
          requiredActions: [
            {
              stepNumber: 1,
              action: 'click',
              selector: 'button.non-existent',
              description: 'Click fake button',
              parameters: {},
            },
          ],
          expectedOutcome: 'Bad',
          status: 'validated',
          clarificationRequired: null,
          readyForExecutionPhase: 5,
          executed: false,
        },
        domain: 'testingurl.dev',
      }),
      env,
    );
    expect(ungroundedRes.status).toBe(422);

    // 3. Sensitive form submission requires explicit confirmation
    const formWorkflow: WorkflowPlan = {
      workflowId: 'wf_form_submit',
      intent: 'navigate_page',
      targetWebsite: 'testingurl.dev',
      targetPage: {
        url: 'https://testingurl.dev/scraping/forms/post',
        path: '/scraping/forms/post',
        pageType: 'form_page',
        title: 'POST Form · TestingURL.dev',
      },
      entities: ['form'],
      constraints: { price: null, filters: [], sorting: null },
      requiredActions: [
        {
          stepNumber: 1,
          action: 'click',
          targetUrl: 'https://testingurl.dev/scraping/forms/post',
          targetPageType: 'form_page',
          selector: 'button[type="submit"]',
          description: 'Submit POST form.',
          parameters: {},
        },
      ],
      expectedOutcome: 'Submit form.',
      status: 'validated',
      clarificationRequired: null,
      readyForExecutionPhase: 5,
      executed: false,
    };

    const needsConfirmRes = await routeRequest(
      makeExecuteRequest('/api/agent/execute', {
        workflow: formWorkflow,
        domain: 'testingurl.dev',
      }),
      env,
    );
    expect(needsConfirmRes.status).toBe(200);
    const needsConfirmBody = (await needsConfirmRes.json()) as {
      data: { status: string; requiresConfirmation: boolean; confirmationPrompt: string };
    };
    expect(needsConfirmBody.data.status).toBe('Needs User Input');
    expect(needsConfirmBody.data.requiresConfirmation).toBe(true);
    expect(needsConfirmBody.data.confirmationPrompt).toContain('confirmation required');

    const confirmedRes = await routeRequest(
      makeExecuteRequest('/api/agent/execute', {
        workflow: formWorkflow,
        domain: 'testingurl.dev',
        confirmSensitiveActions: true,
      }),
      env,
    );
    expect(confirmedRes.status).toBe(200);
    const confirmedBody = (await confirmedRes.json()) as {
      data: { status: string; requiresConfirmation: boolean };
    };
    expect(confirmedBody.data.status).toBe('Pending');
    expect(confirmedBody.data.requiresConfirmation).toBe(false);
  });

  it('reconciles stale Pending execution records to Failed instead of leaving them stuck', async () => {
    const db = createTestD1Database();
    await seedPhase5TestSite(db);
    const env: WorkerEnv = { DB: db, APP_ENV: 'development' };

    const staleIso = '2026-12-01T00:00:00.000Z';
    await createWorkflowExecutionRecord(db, {
      executionId: 'exec_stale_old',
      workflowId: 'wf_old',
      websiteId: 1,
      domain: 'testingurl.dev',
      status: 'Pending',
      summary: 'Old abandoned run',
      nowIso: staleIso,
    });

    const workflow: WorkflowPlan = {
      workflowId: 'wf_pag_new',
      intent: 'navigate_page',
      targetWebsite: 'testingurl.dev',
      targetPage: {
        url: 'https://testingurl.dev/scraping/pagination/page/1',
        path: '/scraping/pagination/page/1',
        pageType: 'pagination_page',
        title: 'Pagination · page 1 · TestingURL.dev',
      },
      entities: ['pagination'],
      constraints: { price: null, filters: [], sorting: null },
      requiredActions: [
        {
          stepNumber: 1,
          action: 'navigate',
          targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageType: 'pagination_page',
          selector: null,
          description: 'Navigate to pagination page 1.',
          parameters: {},
        },
      ],
      expectedOutcome: 'Open pagination page 1.',
      status: 'validated',
      clarificationRequired: null,
      readyForExecutionPhase: 5,
      executed: false,
    };

    const res = await routeRequest(
      makeExecuteRequest('/api/agent/execute', {
        workflow,
        domain: 'testingurl.dev',
      }),
      env,
    );
    expect(res.status).toBe(200);

    const reconciled = await getWorkflowExecutionById(db, 'exec_stale_old');
    expect(reconciled?.status).toBe('Failed');
    expect(reconciled?.completed_at).not.toBeNull();
    expect(reconciled?.error_message).toContain('did not report completion');
  });

  it('Phase 6: persists full audit history (request, intent, workflow, approvals, verifications, recoveries) and keeps Pending distinct from Completed', async () => {
    const db = createTestD1Database();
    await seedPhase5TestSite(db);
    const env: WorkerEnv = { DB: db, APP_ENV: 'development' };

    const workflow: WorkflowPlan = {
      workflowId: 'wf_audit_1',
      intent: 'navigate_page',
      targetWebsite: 'testingurl.dev',
      targetPage: {
        url: 'https://testingurl.dev/scraping/pagination/page/1',
        path: '/scraping/pagination/page/1',
        pageType: 'pagination_page',
        title: 'Pagination · page 1 · TestingURL.dev',
      },
      entities: ['pagination'],
      constraints: { price: null, filters: [], sorting: null },
      requiredActions: [
        {
          stepNumber: 1,
          action: 'navigate',
          targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageType: 'pagination_page',
          selector: null,
          description: 'Open pagination page 1.',
          parameters: {},
        },
      ],
      expectedOutcome: 'Open pagination page 1.',
      status: 'validated',
      clarificationRequired: null,
      readyForExecutionPhase: 5,
      executed: false,
    };

    const execRes = await routeRequest(
      makeExecuteRequest('/api/agent/execute', {
        workflow,
        domain: 'testingurl.dev',
        originalRequest: 'Open pagination page 1',
        detectedIntent: {
          category: 'navigate_page',
          searchQuery: null,
          entities: ['pagination'],
          targetPage: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageCategory: 'pagination_page',
          priceConstraints: null,
          filters: [],
          sorting: null,
          requiredInformation: [],
          expectedOutcome: 'Open pagination page 1.',
          missingInformation: [],
          confidence: 0.96,
        },
      }),
      env,
    );
    expect(execRes.status).toBe(200);
    const execBody = (await execRes.json()) as { data: { executionId: string } };

    // Pending record listed via GET /api/agent/executions must NOT appear completed
    const pendingListRes = await routeRequest(
      new Request('https://worker.local/api/agent/executions?domain=testingurl.dev&limit=10', {
        method: 'GET',
        headers: { Origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' },
      }),
      env,
    );
    expect(pendingListRes.status).toBe(200);
    const pendingListBody = (await pendingListRes.json()) as {
      data: {
        executions: Array<{
          executionId: string;
          status: string;
          completedAt: string | null;
          originalRequest: string | null;
        }>;
      };
    };
    const pendingEntry = pendingListBody.data.executions.find(
      (e) => e.executionId === execBody.data.executionId,
    );
    expect(pendingEntry?.status).toBe('Pending');
    expect(pendingEntry?.completedAt).toBeNull();
    expect(pendingEntry?.originalRequest).toBe('Open pagination page 1');

    // Update execution log with Phase 6 verification, recovery attempts, and user approvals
    const logRes = await routeRequest(
      makeExecuteRequest('/api/agent/execute/log', {
        executionId: execBody.data.executionId,
        domain: 'testingurl.dev',
        status: 'Completed',
        summary: 'Completed 1 step(s).',
        approvals: [
          {
            type: 'execution_run',
            decision: 'approved',
            reason: 'User initiated run.',
            timestamp: '2026-12-08T00:00:00.000Z',
          },
        ],
        verificationResults: [
          {
            stepNumber: 1,
            action: 'navigate',
            checkType: 'navigation',
            verified: true,
            details: 'Arrived at /scraping/pagination/page/1',
            timestamp: '2026-12-08T00:00:01.000Z',
          },
        ],
        recoveryAttempts: [
          {
            stepNumber: 1,
            action: 'click',
            failureType: 'stale_selector',
            strategy: 'reinspect_dom',
            recovered: true,
            details: 'Refreshed DOM selectors and recovered control.',
            timestamp: '2026-12-08T00:00:02.000Z',
          },
        ],
        logs: [
          {
            stepNumber: 1,
            action: 'navigate',
            status: 'Completed',
            result: 'Verified arrival.',
            verified: true,
            timestamp: '2026-12-08T00:00:01.000Z',
          },
        ],
        extractedResults: [],
      }),
      env,
    );
    expect(logRes.status).toBe(200);

    const historyRes = await routeRequest(
      new Request('https://worker.local/api/agent/executions?domain=testingurl.dev&limit=10', {
        method: 'GET',
        headers: { Origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' },
      }),
      env,
    );
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as {
      data: {
        executions: Array<{
          executionId: string;
          status: string;
          completedAt: string | null;
          originalRequest: string | null;
          detectedIntent: { category?: string } | null;
          plannedWorkflow: { workflowId?: string } | null;
          approvals: Array<{ decision: string }>;
          verificationResults: Array<{ checkType: string; verified: boolean }>;
          recoveryAttempts: Array<{ strategy: string; recovered: boolean }>;
        }>;
      };
    };

    const completedEntry = historyBody.data.executions.find(
      (e) => e.executionId === execBody.data.executionId,
    );
    expect(completedEntry?.status).toBe('Completed');
    expect(completedEntry?.completedAt).not.toBeNull();
    expect(completedEntry?.detectedIntent?.category).toBe('navigate_page');
    expect(completedEntry?.plannedWorkflow?.workflowId).toBe('wf_audit_1');
    expect(completedEntry?.approvals[0]?.decision).toBe('approved');
    expect(completedEntry?.verificationResults[0]).toMatchObject({
      checkType: 'navigation',
      verified: true,
    });
    expect(completedEntry?.recoveryAttempts[0]).toMatchObject({
      strategy: 'reinspect_dom',
      recovered: true,
    });
  });
});
