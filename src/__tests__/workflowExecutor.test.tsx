import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WorkflowExecutionCard } from '../components/WorkflowExecutionCard';
import {
  extractVisiblePageDetails,
  resumeWorkflowExecution,
  startWorkflowExecution,
} from '../services/workflowExecutor';
import type {
  AgentExecutePreparePayload,
  ExtensionMessageResponse,
  WorkflowExecutionState,
  WorkflowPlan,
} from '../types/extension';

function makeValidatedWorkflow(overrides: Partial<WorkflowPlan> = {}): WorkflowPlan {
  return {
    workflowId: 'wf_test_exec',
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
        action: 'extract_data',
        targetUrl: null,
        targetPageType: 'pagination_page',
        selector: null,
        description: 'Extract visible pagination links and headings.',
        parameters: {},
      },
    ],
    expectedOutcome: 'Open pagination page 1 and read visible items.',
    status: 'validated',
    clarificationRequired: null,
    readyForExecutionPhase: 5,
    executed: false,
    ...overrides,
  };
}

describe('Phase 5: workflowExecutor (Browser Execution Engine)', () => {
  it('navigates to a verified pagination page on TestingURL.dev, resumes after navigation, and extracts visible DOM info', async () => {
    const workflow = makeValidatedWorkflow();
    const authPayload: AgentExecutePreparePayload = {
      executionId: 'exec_nav_1',
      workflowId: workflow.workflowId,
      domain: 'testingurl.dev',
      status: 'Pending',
      requiresConfirmation: false,
      confirmationPrompt: null,
      sensitiveReasons: [],
      allowedUrls: ['https://testingurl.dev/scraping/pagination/page/1'],
      allowedSelectors: ['a[href="/scraping/pagination/page/2"]'],
      steps: workflow.requiredActions.map((s) => ({
        stepNumber: s.stepNumber,
        action: s.action,
        targetUrl: s.targetUrl ?? null,
        targetPageType: s.targetPageType ?? null,
        selector: s.selector ?? null,
        description: s.description,
        parameters: s.parameters,
        requiresConfirmation: false,
      })),
      validation: {
        valid: true,
        status: 'validated',
        reasons: [],
        issues: [],
        groundedPages: ['https://testingurl.dev/scraping/pagination/page/1'],
        groundedSelectors: [],
        safetyChecksPassed: true,
      },
      timestamp: '2026-12-06T12:00:00.000Z',
    };

    const authorizeMock = vi.fn().mockResolvedValue({
      ok: true,
      data: authPayload,
    } satisfies ExtensionMessageResponse<AgentExecutePreparePayload>);
    const navigateMock = vi.fn();
    let persistedState: WorkflowExecutionState | null = null;
    const persistMock = vi.fn(async (s: WorkflowExecutionState) => {
      persistedState = s;
    });
    const reportLogMock = vi.fn().mockResolvedValue({ ok: true, data: {} });

    const observedStatuses: string[] = [];
    const firstLeg = await startWorkflowExecution(
      workflow,
      (s) => observedStatuses.push(s.status),
      {
        doc: document,
        currentHref: 'https://testingurl.dev/',
        authorizeExecution: authorizeMock,
        navigateToUrl: navigateMock,
        persistState: persistMock,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );

    expect(observedStatuses[0]).toBe('Pending');
    expect(firstLeg.status).toBe('Running');
    expect(firstLeg.awaitingNavigationTo).toBe(
      'https://testingurl.dev/scraping/pagination/page/1',
    );
    expect(navigateMock).toHaveBeenCalledWith(
      'https://testingurl.dev/scraping/pagination/page/1',
    );
    expect(persistedState).not.toBeNull();

    // Simulate landing on https://testingurl.dev/scraping/pagination/page/1 with real visible DOM
    document.title = 'Pagination · page 1 · TestingURL.dev';
    document.body.innerHTML = `
      <main class="site-main">
        <h1>Pagination · page 1</h1>
        <p class="intro">Page 1 of 5</p>
        <div class="grid">
          <a class="card" href="/scraping/ecommerce/product/1" data-product-id="1">
            <h3>Vertex Air Laptop 107</h3>
            <p>$86.00 · <span class="stars" aria-label="2 out of 5 stars">★★☆☆☆</span></p>
          </a>
        </div>
        <nav aria-label="Pagination">
          <a href="/scraping/pagination/page/2" rel="next">Next page</a>
        </nav>
      </main>
    `;

    const resumed = await resumeWorkflowExecution(
      persistedState!,
      (s) => observedStatuses.push(s.status),
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/pagination/page/1',
        persistState: persistMock,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );

    expect(resumed.status).toBe('Completed');
    expect(resumed.errorMessage).toBeNull();
    // Verify no log entry stays Running or Pending once completed
    expect(
      resumed.logs.some((l) => l.status === 'Running' || l.status === 'Pending'),
    ).toBe(false);
    expect(resumed.extractedResults.some((i) => i.kind === 'page_info' && i.title === 'Pagination · page 1')).toBe(true);
    expect(resumed.extractedResults.some((i) => i.kind === 'product' && i.title === 'Vertex Air Laptop 107' && i.price === '$86.00')).toBe(true);
    expect(resumed.extractedResults.some((i) => i.kind === 'pagination' && i.title === 'Next page' && i.verifiedInDom === true)).toBe(true);
    expect(reportLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        executionId: 'exec_nav_1',
        status: 'Completed',
      }),
    );

    document.body.innerHTML = '';
  });

  it('extracts structured DOM-verified pagination URLs with pageType and source even for navigation-only pagination workflows', async () => {
    const navOnlyWorkflow = makeValidatedWorkflow({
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
    });

    document.title = 'Numbered pagination · TestingURL.dev';
    document.body.innerHTML = `
      <main class="site-main">
        <h1>Numbered pagination</h1>
        <p>Page 1 of 6.</p>
        <div class="grid">
          <div class="card" data-product-id="1"><h3>Vertex Air Laptop 107</h3><p>laptops · $86.00</p></div>
        </div>
        <nav class="pagination">
          <span class="active">1</span>
          <a href="/scraping/pagination/page/2">2</a>
          <a href="/scraping/pagination/page/3">3</a>
          <a href="/scraping/pagination/page/2">Next »</a>
        </nav>
      </main>
    `;

    const authorizeMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_pag_only',
        workflowId: navOnlyWorkflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: [
          'https://testingurl.dev/scraping/pagination/page/1',
          'https://testingurl.dev/scraping/pagination/offset',
        ],
        allowedSelectors: [],
        discoveredPages: [
          {
            url: 'https://testingurl.dev/scraping/pagination/page/1',
            path: '/scraping/pagination/page/1',
            title: 'Pagination · page 1 · TestingURL.dev',
            pageType: 'pagination_page',
            source: 'D1 Website Intelligence',
          },
          {
            url: 'https://testingurl.dev/scraping/pagination/offset',
            path: '/scraping/pagination/offset',
            title: 'Pagination · offset/limit · TestingURL.dev',
            pageType: 'pagination_page',
            source: 'D1 Website Intelligence',
          },
        ],
        steps: navOnlyWorkflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: ['https://testingurl.dev/scraping/pagination/page/1'],
          groundedSelectors: [],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-06T12:00:00.000Z',
      },
    });
    const reportLogMock = vi.fn().mockResolvedValue({ ok: true, data: {} });

    const finalState = await startWorkflowExecution(
      navOnlyWorkflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/pagination/page/1',
        authorizeExecution: authorizeMock,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );

    expect(finalState.status).toBe('Completed');
    expect(
      finalState.logs.some((l) => l.status === 'Running' || l.status === 'Pending'),
    ).toBe(false);

    const paginationResults = finalState.extractedResults.filter(
      (item) => item.kind === 'pagination',
    );
    expect(paginationResults.length).toBeGreaterThanOrEqual(2);
    expect(
      paginationResults.some(
        (item) =>
          item.url === 'https://testingurl.dev/scraping/pagination/page/2' &&
          item.pageType === 'pagination_page' &&
          item.source === 'Live DOM' &&
          item.verifiedInDom === true,
      ),
    ).toBe(true);
    expect(
      paginationResults.some(
        (item) =>
          item.url === 'https://testingurl.dev/scraping/pagination/offset' &&
          item.pageType === 'pagination_page' &&
          item.verifiedInDom === false,
      ),
    ).toBe(true);

    document.body.innerHTML = '';
  });

  it('stops safely when a click selector is invalid or ungrounded and logs failure reason', async () => {
    const workflow = makeValidatedWorkflow({
      requiredActions: [
        {
          stepNumber: 1,
          action: 'click',
          targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageType: 'pagination_page',
          selector: 'button#invented-next-btn',
          description: 'Click ungrounded selector.',
          parameters: {},
        },
        {
          stepNumber: 2,
          action: 'extract_data',
          targetUrl: null,
          targetPageType: 'pagination_page',
          selector: null,
          description: 'Should not run after step 1 failure.',
          parameters: {},
        },
      ],
    });

    const authorizeMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_bad_sel',
        workflowId: workflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/scraping/pagination/page/1'],
        allowedSelectors: ['a[href="/scraping/pagination/page/2"]'],
        steps: workflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: [],
          groundedSelectors: [],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-06T12:00:00.000Z',
      },
    });
    const reportLogMock = vi.fn().mockResolvedValue({ ok: true, data: {} });

    const finalState = await startWorkflowExecution(
      workflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/pagination/page/1',
        authorizeExecution: authorizeMock,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );

    expect(finalState.status).toBe('Failed');
    expect(finalState.errorMessage).toContain('not present in grounded Phase 3 DOM inspection records');
    expect(finalState.extractedResults).toEqual([]);
    expect(finalState.logs.some((l) => l.status === 'Failed' && Boolean(l.failureReason))).toBe(true);
    expect(reportLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'Failed' }),
    );
  });

  it('blocks workflow execution on unsupported domains without calling backend authorization', async () => {
    const workflow = makeValidatedWorkflow();
    const authorizeMock = vi.fn();

    const finalState = await startWorkflowExecution(
      workflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://www.google.com/search?q=test',
        authorizeExecution: authorizeMock,
        stepDelayMs: 0,
      },
    );

    expect(authorizeMock).not.toHaveBeenCalled();
    expect(finalState.status).toBe('Failed');
    expect(finalState.errorMessage).toContain('not supported for execution');
  });

  it('pauses with Needs User Input when backend flags sensitive action confirmation', async () => {
    const workflow = makeValidatedWorkflow();
    const authorizeMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_confirm',
        workflowId: workflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Needs User Input',
        requiresConfirmation: true,
        confirmationPrompt: 'Explicit confirmation required before running sensitive actions.',
        sensitiveReasons: ['Form submit detected'],
        allowedUrls: ['https://testingurl.dev/scraping/forms/post'],
        allowedSelectors: ['button[type="submit"]'],
        steps: [],
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: [],
          groundedSelectors: [],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-06T12:00:00.000Z',
      },
    });

    const state = await startWorkflowExecution(
      workflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/',
        authorizeExecution: authorizeMock,
        stepDelayMs: 0,
      },
    );

    expect(state.status).toBe('Needs User Input');
    expect(state.confirmationPrompt).toContain('Explicit confirmation required');
  });

  it('fails safely and reports Failed when extract_data selector matches nothing in live DOM instead of reporting false success', async () => {
    const workflow = makeValidatedWorkflow({
      requiredActions: [
        {
          stepNumber: 1,
          action: 'extract_data',
          targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageType: 'pagination_page',
          selector: '[data-product-id] h3',
          description: 'Extract product titles.',
          parameters: {},
        },
      ],
    });

    document.title = 'Empty page · TestingURL.dev';
    document.body.innerHTML = '<main><h1>No products here</h1></main>';

    const authorizeMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_extract_miss',
        workflowId: workflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/scraping/pagination/page/1'],
        allowedSelectors: ['[data-product-id] h3'],
        steps: workflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: ['https://testingurl.dev/scraping/pagination/page/1'],
          groundedSelectors: ['[data-product-id] h3'],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-07T12:00:00.000Z',
      },
    });
    const reportLogMock = vi.fn().mockResolvedValue({ ok: true, data: {} });

    const finalState = await startWorkflowExecution(
      workflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/pagination/page/1',
        authorizeExecution: authorizeMock,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );

    expect(finalState.status).toBe('Failed');
    expect(finalState.errorMessage).toContain('matched no visible elements');
    expect(reportLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        executionId: 'exec_extract_miss',
        status: 'Failed',
      }),
    );

    document.body.innerHTML = '';
  });

  it('filters extracted product cards strictly by requested numeric price bounds', async () => {
    const workflow = makeValidatedWorkflow({
      constraints: {
        price: { minPrice: null, maxPrice: 300, currency: 'USD' },
        filters: [],
        sorting: null,
      },
      requiredActions: [
        {
          stepNumber: 1,
          action: 'extract_data',
          targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageType: 'pagination_page',
          selector: '[data-product-id] h3',
          description: 'Extract laptops under $300.',
          parameters: { maxPrice: 300 },
        },
      ],
    });

    document.title = 'Laptops · TestingURL.dev';
    document.body.innerHTML = `
      <main>
        <h1>Laptops</h1>
        <a class="card" href="/scraping/ecommerce/product/1" data-product-id="1">
          <h3>Vertex Air Laptop 107</h3>
          <p>$86.00</p>
        </a>
        <a class="card" href="/scraping/ecommerce/product/6" data-product-id="6">
          <h3>Ember Air Laptop 157</h3>
          <p>$336.00</p>
        </a>
      </main>
    `;

    const authorizeMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_price_filter',
        workflowId: workflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/scraping/pagination/page/1'],
        allowedSelectors: ['[data-product-id] h3'],
        steps: workflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: ['https://testingurl.dev/scraping/pagination/page/1'],
          groundedSelectors: ['[data-product-id] h3'],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-07T12:00:00.000Z',
      },
    });
    const reportLogMock = vi.fn().mockResolvedValue({ ok: true, data: {} });

    const finalState = await startWorkflowExecution(
      workflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/pagination/page/1',
        authorizeExecution: authorizeMock,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );

    expect(finalState.status).toBe('Completed');
    const products = finalState.extractedResults.filter((r) => r.kind === 'product');
    expect(products).toHaveLength(1);
    expect(products[0].title).toBe('Vertex Air Laptop 107');
    expect(products[0].price).toBe('$86.00');

    document.body.innerHTML = '';
  });

  it('extracts names, prices, ratings, category, URLs, sorts cheapest/highest rated, and renders verified vs unavailable UI', async () => {
    document.title = 'Laptops · TestingURL.dev';
    document.body.innerHTML = `
      <main>
        <p class="crumb"><a href="/scraping/ecommerce">Ecommerce catalog</a></p>
        <h1>Laptops</h1>
        <div class="grid">
          <a class="card" href="/scraping/ecommerce/product/3" data-product-id="3">
            <h3>Vertex Lite Laptop 127</h3>
            <p>$386.00 · <span class="stars" aria-label="5 out of 5 stars">★★★★★</span></p>
          </a>
          <a class="card" href="/scraping/ecommerce/product/1" data-product-id="1">
            <h3>Vertex Air Laptop 107</h3>
            <p>$136.00 · <span class="stars" aria-label="2 out of 5 stars">★★☆☆☆</span></p>
          </a>
          <a class="card" href="/scraping/ecommerce/product/2" data-product-id="2">
            <h3>Ember Max Laptop 117</h3>
            <p>$249.00</p>
          </a>
        </div>
      </main>
    `;

    // 1. Sort by lowest price (cheapest first) with range $100-$400
    const workflow = makeValidatedWorkflow({
      constraints: {
        price: { minPrice: 100, maxPrice: 400, currency: 'USD' },
        filters: [],
        sorting: { field: 'price', order: 'ascending' },
      },
      requiredActions: [
        {
          stepNumber: 1,
          action: 'extract_data',
          targetUrl: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
          targetPageType: 'category_listing',
          selector: '[data-product-id] h3',
          description: 'Extract laptop details.',
          parameters: { minPrice: 100, maxPrice: 400 },
        },
        {
          stepNumber: 2,
          action: 'sort',
          targetUrl: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
          targetPageType: 'category_listing',
          selector: null,
          description: 'Sort cheapest first.',
          parameters: { field: 'price', order: 'ascending' },
        },
      ],
    });

    const authorizeMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_sort_price',
        workflowId: workflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/scraping/ecommerce/category/laptops'],
        allowedSelectors: ['[data-product-id] h3'],
        steps: workflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: ['https://testingurl.dev/scraping/ecommerce/category/laptops'],
          groundedSelectors: ['[data-product-id] h3'],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-07T12:00:00.000Z',
      },
    });
    const reportLogMock = vi.fn().mockResolvedValue({ ok: true, data: {} });

    const finalState = await startWorkflowExecution(
      workflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
        authorizeExecution: authorizeMock,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );

    expect(finalState.status).toBe('Completed');
    const sortedProducts = finalState.extractedResults.filter((i) => i.kind === 'product');
    expect(sortedProducts.map((p) => p.title)).toEqual([
      'Vertex Air Laptop 107',
      'Ember Max Laptop 117',
      'Vertex Lite Laptop 127',
    ]);
    expect(sortedProducts[0]).toMatchObject({
      price: '$136.00',
      rating: '2 / 5',
      category: 'Laptops',
      url: 'https://testingurl.dev/scraping/ecommerce/product/1',
      verifiedInDom: true,
    });
    expect(sortedProducts[1].rating).toBeNull();
    expect(sortedProducts[1].unavailableFields).toContain('rating');

    // Render UI and verify table + count + verified/unavailable distinction
    render(<WorkflowExecutionCard execution={finalState} />);
    expect(screen.getByTestId('execution-products-results')).toHaveTextContent(
      'Matching Products (3)',
    );
    const table = screen.getByTestId('execution-products-table');
    expect(table).toHaveTextContent('Vertex Air Laptop 107');
    expect(table).toHaveTextContent('$136.00');
    expect(table).toHaveTextContent('★ 2 / 5');
    expect(table).toHaveTextContent('Unavailable');

    // 2. Verify product detail page DOM extraction
    document.body.innerHTML = `
      <main>
        <p class="crumb"><a href="/scraping/ecommerce">Ecommerce catalog</a> / <a href="/scraping/ecommerce/category/laptops">Laptops</a></p>
        <div class="product-info">
          <h1 data-field="name">Vertex Air Laptop 107</h1>
          <p class="product-price" data-field="price" data-value="86">$86.00</p>
          <p data-field="rating" data-value="4"><span class="stars" aria-label="4 out of 5 stars">★★★★☆</span> (4/5)</p>
        </div>
      </main>
    `;
    const detailExtracted = extractVisiblePageDetails(document, 'https://testingurl.dev', {
      currentHref: 'https://testingurl.dev/scraping/ecommerce/product/1',
    });
    const primaryProduct = detailExtracted.find((i) => i.kind === 'product');
    expect(primaryProduct).toMatchObject({
      title: 'Vertex Air Laptop 107',
      price: '$86.00',
      priceNumeric: 86,
      rating: '4 / 5',
      ratingNumeric: 4,
      category: 'Laptops',
      url: 'https://testingurl.dev/scraping/ecommerce/product/1',
      verifiedInDom: true,
    });

    document.body.innerHTML = '';
  });

  it('BUG 1 & BUG 2 regression: executes price range apply_filter ($200-$500) and verifies #site-search-results match vs empty search', async () => {
    // 1. Price range filtering via apply_filter step (minPrice: 200, maxPrice: 500)
    document.title = 'Laptops · TestingURL.dev';
    document.body.innerHTML = `
      <main>
        <h1>Laptops</h1>
        <div class="grid">
          <a class="card" href="/scraping/ecommerce/product/1" data-product-id="1">
            <h3>Vertex Air Laptop 107</h3>
            <p>$86.00</p>
          </a>
          <a class="card" href="/scraping/ecommerce/product/4" data-product-id="4">
            <h3>Ember Pro Laptop 137</h3>
            <p>$236.00</p>
          </a>
          <a class="card" href="/scraping/ecommerce/product/8" data-product-id="8">
            <h3>Ember Lite Laptop 177</h3>
            <p>$436.00</p>
          </a>
          <a class="card" href="/scraping/ecommerce/product/12" data-product-id="12">
            <h3>Vertex Max Laptop 217</h3>
            <p>$636.00</p>
          </a>
        </div>
      </main>
    `;

    const rangeWorkflow = makeValidatedWorkflow({
      constraints: {
        price: { minPrice: 200, maxPrice: 500, currency: 'USD' },
        filters: [{ field: 'price', operator: 'range', value: '200-500' }],
        sorting: null,
      },
      requiredActions: [
        {
          stepNumber: 1,
          action: 'extract_data',
          targetUrl: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
          targetPageType: 'category_listing',
          selector: '[data-product-id] h3',
          description: 'Extract all laptop cards.',
          parameters: {},
        },
        {
          stepNumber: 2,
          action: 'apply_filter',
          targetUrl: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
          targetPageType: 'category_listing',
          selector: null,
          description: 'Filter laptops between $200 and $500.',
          parameters: { field: 'price', operator: 'range', minPrice: 200, maxPrice: 500, value: '200-500' },
        },
      ],
    });

    const authorizeRange = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_range_200_500',
        workflowId: rangeWorkflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/scraping/ecommerce/category/laptops'],
        allowedSelectors: ['[data-product-id] h3'],
        steps: rangeWorkflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: [],
          groundedSelectors: [],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-08T00:00:00.000Z',
      },
    });
    const reportLogMock = vi.fn().mockResolvedValue({ ok: true, data: {} });

    const rangeState = await startWorkflowExecution(
      rangeWorkflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
        authorizeExecution: authorizeRange,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );

    expect(rangeState.status).toBe('Completed');
    const filteredProducts = rangeState.extractedResults.filter((r) => r.kind === 'product');
    expect(filteredProducts.map((p) => p.title)).toEqual([
      'Ember Pro Laptop 137',
      'Ember Lite Laptop 177',
    ]);

    // 2. Site search execution on #site-search-input (without confirmation prompt blocking read-only search)
    document.body.innerHTML = `
      <header class="site-header">
        <div class="site-search" id="site-search">
          <input type="search" id="site-search-input" aria-label="Search pages by name or description" />
          <div id="site-search-results" class="search-results" role="listbox" hidden></div>
        </div>
      </header>
      <main><h1>TestingURL.dev</h1></main>
    `;

    const searchInput = document.getElementById('site-search-input') as HTMLInputElement;
    const searchResultsEl = document.getElementById('site-search-results') as HTMLElement;
    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      searchResultsEl.hidden = false;
      searchResultsEl.removeAttribute('hidden');
      if (q === 'laptops') {
        searchResultsEl.innerHTML = `
          <a href="/scraping/ecommerce/category/laptops">
            <span class="sr-title">Category listing · Laptops</span>
            <span class="sr-desc">Products within one category.</span>
          </a>
        `;
      } else {
        searchResultsEl.innerHTML = `<div class="search-empty">No pages match "${q}".</div>`;
      }
    });

    const buildSearchWorkflow = (query: string) =>
      makeValidatedWorkflow({
        intent: 'search_products',
        entities: [query],
        targetPage: {
          url: 'https://testingurl.dev/',
          path: '/',
          pageType: 'homepage',
          title: 'TestingURL.dev',
        },
        requiredActions: [
          {
            stepNumber: 1,
            action: 'input_text',
            targetUrl: 'https://testingurl.dev/',
            targetPageType: 'homepage',
            selector: '#site-search-input',
            description: `Type "${query}" in site search.`,
            parameters: { text: query },
          },
          {
            stepNumber: 2,
            action: 'extract_data',
            targetUrl: 'https://testingurl.dev/',
            targetPageType: 'homepage',
            selector: null,
            description: 'Extract verified live search results.',
            parameters: { query },
          },
        ],
      });

    // 2a. Query "gaming laptops" yields .search-empty -> must Fail honestly, never claim false success
    const gamingWorkflow = buildSearchWorkflow('gaming laptops');
    const gamingAuth = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_search_gaming',
        workflowId: gamingWorkflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/'],
        allowedSelectors: ['#site-search-input'],
        steps: gamingWorkflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: [],
          groundedSelectors: ['#site-search-input'],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-08T00:00:00.000Z',
      },
    });

    const gamingState = await startWorkflowExecution(
      gamingWorkflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/',
        authorizeExecution: gamingAuth,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );
    expect(gamingState.status).toBe('Failed');
    expect(gamingState.errorMessage).toContain('No pages match "gaming laptops"');

    // 2b. Query "laptops" yields real matching link -> Completed with verified result
    const laptopsSearchWorkflow = buildSearchWorkflow('laptops');
    const laptopsAuth = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_search_laptops',
        workflowId: laptopsSearchWorkflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/'],
        allowedSelectors: ['#site-search-input'],
        steps: laptopsSearchWorkflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: [],
          groundedSelectors: ['#site-search-input'],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-08T00:00:00.000Z',
      },
    });

    const laptopsSearchState = await startWorkflowExecution(
      laptopsSearchWorkflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/',
        authorizeExecution: laptopsAuth,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );
    expect(laptopsSearchState.status).toBe('Completed');
    expect(laptopsSearchState.extractedResults).toHaveLength(1);
    expect(laptopsSearchState.extractedResults[0]).toMatchObject({
      kind: 'listing',
      title: 'Category listing · Laptops',
      url: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
      verifiedInDom: true,
    });

    document.body.innerHTML = '';
  });

  it('Phase 6: covers failed navigation, missing DOM element, failed select verification, DOM re-inspection recovery, and user cancellation/rejection', async () => {
    const reportLogMock = vi.fn().mockResolvedValue({ ok: true, data: {} });

    // 1. Failed navigation on resume + dependent step never executes
    const dependentStepSpy = vi.fn();
    const navMismatchState = await resumeWorkflowExecution(
      {
        executionId: 'exec_nav_fail',
        workflowId: 'wf_nav_fail',
        domain: 'testingurl.dev',
        workflow: makeValidatedWorkflow(),
        status: 'Running',
        currentStepIndex: 0,
        awaitingNavigationTo: 'https://testingurl.dev/scraping/pagination/page/2',
        allowedUrls: [
          'https://testingurl.dev/scraping/pagination/page/1',
          'https://testingurl.dev/scraping/pagination/page/2',
        ],
        allowedSelectors: [],
        steps: [
          {
            stepNumber: 1,
            action: 'navigate',
            targetUrl: 'https://testingurl.dev/scraping/pagination/page/2',
            targetPageType: 'pagination_page',
            selector: null,
            description: 'Navigate to page 2.',
            parameters: {},
            requiresConfirmation: false,
          },
          {
            stepNumber: 2,
            action: 'extract_data',
            targetUrl: null,
            targetPageType: 'pagination_page',
            selector: null,
            description: 'Dependent extract step.',
            parameters: {},
            requiresConfirmation: false,
          },
        ],
        logs: [],
        extractedResults: [],
        confirmationPrompt: null,
        summary: null,
        errorMessage: null,
        startedAt: '2026-12-08T00:00:00.000Z',
        updatedAt: '2026-12-08T00:00:00.000Z',
      },
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/pagination/page/1',
        reinspectDom: dependentStepSpy,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
    );
    expect(navMismatchState.status).toBe('Failed');
    expect(navMismatchState.errorMessage).toContain('Navigation verification failed');
    expect(navMismatchState.extractedResults).toEqual([]);
    expect(navMismatchState.verificationResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ checkType: 'navigation', verified: false }),
      ]),
    );
    expect(dependentStepSpy).not.toHaveBeenCalled();

    // 2. Recoverable error -> reinspectDom restores stale selector and execution completes
    document.body.innerHTML = `<main><button id="recovered-btn" type="button">Filter</button></main>`;
    const recoverableWorkflow = makeValidatedWorkflow({
      requiredActions: [
        {
          stepNumber: 1,
          action: 'click',
          targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageType: 'pagination_page',
          selector: '#recovered-btn',
          description: 'Click dynamically recovered button.',
          parameters: {},
        },
      ],
    });
    const staleAuthMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_recover_ok',
        workflowId: recoverableWorkflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/scraping/pagination/page/1'],
        allowedSelectors: ['#old-btn'],
        steps: recoverableWorkflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: [],
          groundedSelectors: ['#old-btn'],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-08T00:00:00.000Z',
      },
    });
    const reinspectSuccess = vi.fn().mockResolvedValue(['#recovered-btn']);
    const recoveredState = await startWorkflowExecution(
      recoverableWorkflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/pagination/page/1',
        authorizeExecution: staleAuthMock,
        reinspectDom: reinspectSuccess,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
        retryDelayMs: 0,
      },
    );
    expect(reinspectSuccess).toHaveBeenCalledTimes(1);
    expect(recoveredState.status).toBe('Completed');
    expect(recoveredState.recoveryAttempts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          strategy: 'reinspect_dom',
          recovered: true,
        }),
      ]),
    );

    // 3. Unrecoverable missing DOM element stops execution + requests clarification + never runs dependent step
    document.body.innerHTML = `<main><h1>Empty</h1></main>`;
    const unrecoverableWorkflow = makeValidatedWorkflow({
      requiredActions: [
        {
          stepNumber: 1,
          action: 'click',
          targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageType: 'pagination_page',
          selector: '#missing-control',
          description: 'Click missing control.',
          parameters: {},
        },
        {
          stepNumber: 2,
          action: 'extract_data',
          targetUrl: null,
          targetPageType: 'pagination_page',
          selector: null,
          description: 'Dependent extract that must not run.',
          parameters: {},
        },
      ],
    });
    const missingAuth = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_missing_ctrl',
        workflowId: unrecoverableWorkflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/scraping/pagination/page/1'],
        allowedSelectors: ['#missing-control'],
        steps: unrecoverableWorkflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: [],
          groundedSelectors: [],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-08T00:00:00.000Z',
      },
    });
    const reinspectEmpty = vi.fn().mockResolvedValue([]);
    const missingState = await startWorkflowExecution(
      unrecoverableWorkflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/pagination/page/1',
        authorizeExecution: missingAuth,
        reinspectDom: reinspectEmpty,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
        retryDelayMs: 0,
      },
    );
    expect(missingState.status).toBe('Failed');
    expect(missingState.clarificationRequired).toContain('did not locate the control');
    expect(missingState.logs.some((l) => l.stepNumber === 2)).toBe(false);

    // 4. Failed select verification (disabled/missing option fails verification check)
    document.body.innerHTML = `<select id="sort-select"><option value="asc">Low</option></select>`;
    const selectWorkflow = makeValidatedWorkflow({
      requiredActions: [
        {
          stepNumber: 1,
          action: 'select_option',
          targetUrl: 'https://testingurl.dev/scraping/pagination/page/1',
          targetPageType: 'pagination_page',
          selector: '#sort-select',
          description: 'Select non-matching option.',
          parameters: { value: 'invalid_option' },
        },
      ],
    });
    const selectAuth = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_select_fail',
        workflowId: selectWorkflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/scraping/pagination/page/1'],
        allowedSelectors: ['#sort-select'],
        steps: selectWorkflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: [],
          groundedSelectors: ['#sort-select'],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-08T00:00:00.000Z',
      },
    });
    const selectFailState = await startWorkflowExecution(
      selectWorkflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/pagination/page/1',
        authorizeExecution: selectAuth,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
      },
      true,
    );
    expect(selectFailState.status).toBe('Failed');
    expect(selectFailState.errorMessage).toContain('not found or disabled');

    // 5. User cancellation records cancelled approval Decision in audit state
    const cancelWorkflow = makeValidatedWorkflow();
    const cancelAuth = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_user_cancel',
        workflowId: cancelWorkflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/scraping/pagination/page/1'],
        allowedSelectors: [],
        steps: cancelWorkflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: [],
          groundedSelectors: [],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-08T00:00:00.000Z',
      },
    });
    const cancelledState = await startWorkflowExecution(
      cancelWorkflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/pagination/page/1',
        authorizeExecution: cancelAuth,
        reportExecutionLog: reportLogMock,
        isCancelled: () => true,
        stepDelayMs: 0,
      },
    );
    expect(cancelledState.status).toBe('Failed');
    expect(cancelledState.approvals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'execution_run', decision: 'cancelled' }),
      ]),
    );

    // 6. User rejection of sensitive confirmation via UI callback
    const rejectSpy = vi.fn();
    render(
      <WorkflowExecutionCard
        execution={{
          executionId: 'exec_reject_ui',
          workflowId: 'wf_form',
          domain: 'testingurl.dev',
          workflow: makeValidatedWorkflow(),
          status: 'Needs User Input',
          currentStepIndex: 0,
          awaitingNavigationTo: null,
          allowedUrls: [],
          allowedSelectors: [],
          steps: [],
          logs: [],
          extractedResults: [],
          confirmationPrompt: 'Confirm form submission?',
          summary: 'Awaiting user confirmation.',
          errorMessage: null,
          startedAt: '2026-12-08T00:00:00.000Z',
          updatedAt: '2026-12-08T00:00:00.000Z',
        }}
        onConfirmSensitive={vi.fn()}
        onRejectConfirmation={rejectSpy}
      />,
    );
    fireEvent.click(screen.getByTestId('reject-sensitive-execution-button'));
    expect(rejectSpy).toHaveBeenCalledTimes(1);

    document.body.innerHTML = '';
  });

  it('MVP E2E regression: extracts ecommerce category cards, infinite-scroll multi-cards without link collision, and handles reinspect timeout', async () => {
    const reportLogMock = vi.fn().mockResolvedValue({ ok: true, data: {} });

    // 1. Ecommerce category browsing (/scraping/ecommerce)
    document.title = 'E-commerce · TestingURL.dev';
    document.body.innerHTML = `
      <main>
        <h1>E-commerce</h1>
        <div class="grid">
          <a class="card category-card" href="/scraping/ecommerce/category/laptops" data-category="laptops"><h3>Laptops</h3><p>15 products</p></a>
          <a class="card category-card" href="/scraping/ecommerce/category/headphones" data-category="headphones"><h3>Headphones</h3><p>15 products</p></a>
        </div>
      </main>
    `;
    const categories = extractVisiblePageDetails(document, 'https://testingurl.dev', {
      currentHref: 'https://testingurl.dev/scraping/ecommerce',
    }).filter((r) => r.kind === 'category');
    expect(categories).toHaveLength(2);
    expect(categories.map((c) => c.title)).toEqual(['Laptops', 'Headphones']);

    // 2. Infinite-scroll page multiple product cards (<div class="card" data-product-id="..."> without href)
    document.title = 'Infinite scroll · TestingURL.dev';
    document.body.innerHTML = `
      <main>
        <h1>Infinite scroll</h1>
        <div class="grid" id="items">
          <div class="card" data-product-id="1"><h3>Vertex Air Laptop 107</h3><p>laptops · $86.00</p></div>
          <div class="card" data-product-id="2"><h3>Nimbus Pro Phone 117</h3><p>phones · $136.00</p></div>
          <div class="card" data-product-id="3"><h3>Drift Air Headphones 317</h3><p>headphones · $546.00</p></div>
        </div>
        <div id="sentinel" data-offset="10"></div>
      </main>
    `;
    const infiniteProducts = extractVisiblePageDetails(document, 'https://testingurl.dev', {
      currentHref: 'https://testingurl.dev/scraping/infinite-scroll',
    }).filter((r) => r.kind === 'product');
    expect(infiniteProducts).toHaveLength(3);
    expect(infiniteProducts.map((p) => p.title)).toEqual([
      'Vertex Air Laptop 107',
      'Nimbus Pro Phone 117',
      'Drift Air Headphones 317',
    ]);
    expect(infiniteProducts[0].url).toBeNull();
    expect(infiniteProducts[0].category).toBe('Laptops');
    expect(infiniteProducts[0].unavailableFields).toContain('rating');

    // 3. Timeout during stalled DOM re-inspection fails safely and blocks dependent step
    document.body.innerHTML = `<main><h1>Headphones</h1></main>`;
    const timeoutWorkflow = makeValidatedWorkflow({
      requiredActions: [
        {
          stepNumber: 1,
          action: 'click',
          targetUrl: 'https://testingurl.dev/scraping/ecommerce/category/headphones',
          targetPageType: 'category_listing',
          selector: '#stalled-btn',
          description: 'Click button that triggers stalled re-inspection.',
          parameters: {},
        },
        {
          stepNumber: 2,
          action: 'extract_data',
          targetUrl: null,
          targetPageType: 'category_listing',
          selector: null,
          description: 'Dependent extract step that must not run.',
          parameters: {},
        },
      ],
    });
    const timeoutAuth = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        executionId: 'exec_timeout_recovery',
        workflowId: timeoutWorkflow.workflowId,
        domain: 'testingurl.dev',
        status: 'Pending',
        requiresConfirmation: false,
        confirmationPrompt: null,
        sensitiveReasons: [],
        allowedUrls: ['https://testingurl.dev/scraping/ecommerce/category/headphones'],
        allowedSelectors: ['#stalled-btn'],
        steps: timeoutWorkflow.requiredActions.map((s) => ({
          ...s,
          targetUrl: s.targetUrl ?? null,
          targetPageType: s.targetPageType ?? null,
          selector: s.selector ?? null,
          requiresConfirmation: false,
        })),
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: [],
          groundedSelectors: [],
          safetyChecksPassed: true,
        },
        timestamp: '2026-12-08T00:00:00.000Z',
      },
    });
    const stalledReinspect = vi.fn(
      () => new Promise<string[]>(() => {}),
    );
    const timeoutState = await startWorkflowExecution(
      timeoutWorkflow,
      () => {},
      {
        doc: document,
        currentHref: 'https://testingurl.dev/scraping/ecommerce/category/headphones',
        authorizeExecution: timeoutAuth,
        reinspectDom: stalledReinspect,
        reportExecutionLog: reportLogMock,
        stepDelayMs: 0,
        retryDelayMs: 0,
        stepTimeoutMs: 25,
      },
    );
    expect(timeoutState.status).toBe('Failed');
    expect(timeoutState.logs.some((l) => l.stepNumber === 2)).toBe(false);
    expect(timeoutState.recoveryAttempts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          strategy: 'reinspect_dom',
          recovered: false,
        }),
      ]),
    );

    document.body.innerHTML = '';
  });
});
