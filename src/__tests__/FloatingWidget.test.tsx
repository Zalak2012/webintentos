import React, { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FloatingWidget } from '../components/FloatingWidget';
import { EXAMPLE_PROMPTS, PHASE_4_NOTICE, UNSUPPORTED_SITE_COPY } from '../config/constants';
import { detectWebsiteSupport } from '../config/supportedDomains';
import type {
  AgentInterpretPayload,
  AgentMessagePayload,
  DomInspectionReport,
  DomInspectionResponseData,
  ExtensionMessageResponse,
  WebsiteDiscoveryData,
  WebsiteStatusData,
} from '../types/extension';

interface ControlledWidgetProps {
  hostname: string;
  onSendMessage?: (
    message: string,
    domain: string,
  ) => Promise<ExtensionMessageResponse<AgentMessagePayload>>;
  onInterpretIntent?: (
    message: string,
    domain: string,
    currentUrl?: string,
  ) => Promise<ExtensionMessageResponse<AgentInterpretPayload>>;
  onFetchWebsiteStatus?: (
    domain: string,
  ) => Promise<ExtensionMessageResponse<WebsiteStatusData>>;
  onDiscoverWebsite?: (
    domain: string,
  ) => Promise<ExtensionMessageResponse<WebsiteDiscoveryData>>;
  onRefreshWebsite?: (
    domain: string,
  ) => Promise<ExtensionMessageResponse<WebsiteDiscoveryData>>;
  onSendDomInspection?: (
    report: DomInspectionReport,
  ) => Promise<ExtensionMessageResponse<DomInspectionResponseData>>;
  onNavigateToUrl?: (url: string) => void;
  initialOpen?: boolean;
}

const ControlledWidget: React.FC<ControlledWidgetProps> = ({
  hostname,
  onSendMessage,
  onInterpretIntent,
  onFetchWebsiteStatus = vi.fn().mockResolvedValue({
    ok: true,
    data: {
      domain: 'testingurl.dev',
      discoveryCompleted: false,
      lastCrawledAt: null,
      totalPages: 0,
      cacheStatus: 'empty',
      cacheExpiresAt: null,
      categories: [],
      elementsCount: 0,
    },
  }),
  onDiscoverWebsite,
  onRefreshWebsite,
  onSendDomInspection,
  onNavigateToUrl,
  initialOpen = false,
}) => {
  const [isOpen, setIsOpen] = useState(initialOpen);
  const [isMinimized, setIsMinimized] = useState(false);
  const detection = detectWebsiteSupport(hostname, 'https:');

  return (
    <FloatingWidget
      detection={detection}
      isOpen={isOpen}
      isMinimized={isMinimized}
      onToggleOpen={() => {
        setIsOpen((prev) => !prev);
        setIsMinimized(false);
      }}
      onClose={() => {
        setIsOpen(false);
        setIsMinimized(false);
      }}
      onMinimize={() => {
        setIsOpen(true);
        setIsMinimized(true);
      }}
      onRestore={() => {
        setIsOpen(true);
        setIsMinimized(false);
      }}
      onSendMessage={onSendMessage}
      onInterpretIntent={onInterpretIntent}
      onFetchWebsiteStatus={onFetchWebsiteStatus}
      onDiscoverWebsite={onDiscoverWebsite}
      onRefreshWebsite={onRefreshWebsite}
      onSendDomInspection={onSendDomInspection}
      onNavigateToUrl={onNavigateToUrl}
      enableAutoDomInspection={false}
    />
  );
};

describe('FloatingWidget and panels (Phase 1, 2, 3 & 4)', () => {
  it('displays loading state and validated Phase 4 workflow plan on Send', async () => {
    const user = userEvent.setup();

    let resolveInterpret!: (value: ExtensionMessageResponse<AgentInterpretPayload>) => void;
    const mockInterpret = vi.fn(
      () =>
        new Promise<ExtensionMessageResponse<AgentInterpretPayload>>((resolve) => {
          resolveInterpret = resolve;
        }),
    );

    render(<ControlledWidget hostname="testingurl.dev" onInterpretIntent={mockInterpret} />);

    const launcher = screen.getByTestId('floating-launcher-button');
    await user.click(launcher);

    expect(screen.getByTestId('supported-assistant-panel')).toBeInTheDocument();
    expect(screen.getByText('WebIntentOS')).toBeInTheDocument();
    expect(screen.getByTestId('connection-status')).toHaveTextContent('TestingURL.dev');
    expect(screen.getByTestId('website-intelligence-section')).toBeInTheDocument();
    expect(screen.getByTestId('phase-4-notice')).toHaveTextContent(PHASE_4_NOTICE);

    for (const prompt of EXAMPLE_PROMPTS) {
      expect(screen.getByRole('button', { name: prompt })).toBeInTheDocument();
    }

    await user.click(screen.getByRole('button', { name: EXAMPLE_PROMPTS[0] }));
    expect(screen.getByRole('textbox')).toHaveValue(EXAMPLE_PROMPTS[0]);

    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(mockInterpret).toHaveBeenCalledWith(
      EXAMPLE_PROMPTS[0],
      'testingurl.dev',
      expect.any(String),
    );
    expect(screen.getByTestId('backend-loading-state')).toBeInTheDocument();

    resolveInterpret({
      ok: true,
      data: {
        success: true,
        model: '@cf/meta/llama-3.1-8b-instruct-fp8',
        intent: {
          category: 'filter_results',
          searchQuery: null,
          entities: ['products'],
          targetPage: 'https://testingurl.dev/scraping/ecommerce',
          targetPageCategory: 'category_listing',
          priceConstraints: { minPrice: null, maxPrice: 1000, currency: 'USD' },
          filters: [{ field: 'price', operator: 'less_than', value: 1000 }],
          sorting: null,
          requiredInformation: ['products'],
          expectedOutcome: 'Show products under 1000.',
          missingInformation: [],
          confidence: 0.94,
        },
        websiteContext: {
          domain: 'testingurl.dev',
          discoveryCompleted: true,
          lastCrawledAt: '2026-12-05T00:00:00.000Z',
          totalPages: 180,
          categories: [{ category: 'category_listing', count: 6 }],
          relevantPages: [],
          interactiveElements: [],
          capabilities: {
            hasProductListings: true,
            hasProductDetails: true,
            hasSearchControls: true,
            hasFilterControls: true,
            hasSortControls: false,
            hasForms: true,
            hasSortableTables: true,
          },
        },
        workflow: {
          workflowId: 'wf_test_1',
          intent: 'filter_results',
          targetWebsite: 'testingurl.dev',
          targetPage: {
            url: 'https://testingurl.dev/scraping/ecommerce',
            path: '/scraping/ecommerce',
            pageType: 'category_listing',
            title: 'E-commerce Scraping',
          },
          entities: ['products'],
          constraints: {
            price: { minPrice: null, maxPrice: 1000, currency: 'USD' },
            filters: [{ field: 'price', operator: 'less_than', value: 1000 }],
            sorting: null,
          },
          requiredActions: [
            {
              stepNumber: 1,
              action: 'navigate',
              targetUrl: 'https://testingurl.dev/scraping/ecommerce',
              targetPageType: 'category_listing',
              selector: null,
              description: 'Navigate to ecommerce listing.',
              parameters: {},
            },
          ],
          expectedOutcome: 'Filter products under 1000.',
          status: 'validated',
          clarificationRequired: null,
          readyForExecutionPhase: 5,
          executed: false,
        },
        validation: {
          valid: true,
          status: 'validated',
          reasons: [],
          issues: [],
          groundedPages: ['https://testingurl.dev/scraping/ecommerce'],
          groundedSelectors: [],
          safetyChecksPassed: true,
        },
        clarification: null,
        timestamp: '2026-12-05T00:00:00.000Z',
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId('workflow-plan-card')).toBeInTheDocument();
    });
    expect(screen.getByTestId('workflow-status-badge')).toHaveTextContent(
      'Workflow validated',
    );
    expect(screen.getByTestId('detected-intent-label')).toHaveTextContent(
      'filter results',
    );
    expect(screen.getByTestId('workflow-steps-list')).toHaveTextContent(
      'Navigate to ecommerce listing.',
    );
    expect(screen.getByTestId('phase-5-execution-notice')).toHaveTextContent(
      'Ready for execution in Phase 5',
    );
    expect(screen.getByTestId('execute-workflow-button')).toBeInTheDocument();

    // Minimize, restore, close, reopen
    await user.click(screen.getByRole('button', { name: 'Minimize panel' }));
    expect(screen.getByTestId('minimized-bar')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Restore panel' }));
    expect(screen.getByTestId('workflow-plan-card')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(screen.queryByTestId('supported-assistant-panel')).not.toBeInTheDocument();

    await user.click(launcher);
    expect(screen.getByTestId('supported-assistant-panel')).toBeInTheDocument();
  });

  it('displays clarification question and AI service unavailable states cleanly', async () => {
    const user = userEvent.setup();
    const mockInterpret = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        data: {
          success: true,
          model: '@cf/meta/llama-3.1-8b-instruct-fp8',
          intent: {
            category: 'filter_results',
            searchQuery: null,
            entities: ['products'],
            targetPage: 'https://testingurl.dev/scraping/ecommerce',
            targetPageCategory: 'category_listing',
            priceConstraints: null,
            filters: [],
            sorting: null,
            requiredInformation: ['maxPrice'],
            expectedOutcome: 'Clarify budget.',
            missingInformation: ['maxPrice'],
            confidence: 0.7,
          },
          websiteContext: {
            domain: 'testingurl.dev',
            discoveryCompleted: true,
            lastCrawledAt: '2026-12-05T00:00:00.000Z',
            totalPages: 180,
            categories: [],
            relevantPages: [],
            interactiveElements: [],
            capabilities: {
              hasProductListings: true,
              hasProductDetails: true,
              hasSearchControls: false,
              hasFilterControls: false,
              hasSortControls: false,
              hasForms: false,
              hasSortableTables: false,
            },
          },
          workflow: {
            workflowId: 'wf_clarify',
            intent: 'filter_results',
            targetWebsite: 'testingurl.dev',
            targetPage: {
              url: 'https://testingurl.dev/scraping/ecommerce',
              path: '/scraping/ecommerce',
              pageType: 'category_listing',
              title: null,
            },
            entities: ['products'],
            constraints: { price: null, filters: [], sorting: null },
            requiredActions: [],
            expectedOutcome: 'Clarify budget.',
            status: 'clarification_required',
            clarificationRequired: 'What is your maximum budget?',
            readyForExecutionPhase: 5,
            executed: false,
          },
          validation: {
            valid: false,
            status: 'clarification_required',
            reasons: [],
            issues: [],
            groundedPages: [],
            groundedSelectors: [],
            safetyChecksPassed: true,
          },
          clarification: {
            question: 'What is your maximum budget?',
            missingFields: ['maxPrice'],
            suggestions: ['Under 500'],
          },
          timestamp: '2026-12-05T00:00:00.000Z',
        },
      })
      .mockResolvedValueOnce({
        ok: false,
        error: 'Cloudflare Workers AI binding "AI" is not configured.',
        errorCode: 'AI_SERVICE_UNAVAILABLE',
      });

    render(<ControlledWidget hostname="testingurl.dev" onInterpretIntent={mockInterpret} />);
    await user.click(screen.getByTestId('floating-launcher-button'));

    await user.type(screen.getByRole('textbox'), 'Find something cheap.');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(screen.getByTestId('clarification-prompt-box')).toBeInTheDocument();
    });
    expect(screen.getByTestId('clarification-prompt-box')).toHaveTextContent(
      'What is your maximum budget?',
    );
    await user.click(screen.getByRole('button', { name: 'Under 500' }));
    expect(screen.getByRole('textbox')).toHaveValue('Under 500');

    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(screen.getByTestId('ai-unavailable-alert')).toBeInTheDocument();
    });
    expect(screen.getByTestId('ai-unavailable-alert')).toHaveTextContent(
      'AI service unavailable',
    );
  });

  it('supports website discovery, category display, refresh, and error state in Website Intelligence section', async () => {
    const user = userEvent.setup();
    const mockDiscover = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        domain: 'testingurl.dev',
        sitemapUrl: 'https://testingurl.dev/sitemap.xml',
        cacheStatus: 'miss',
        cacheExpiresAt: '2026-12-03T00:00:00.000Z',
        lastCrawledAt: '2026-12-02T23:00:00.000Z',
        sitemapsProcessed: 1,
        pagesDiscovered: 42,
        pagesMetadataProcessed: 25,
        rejectedUrlsCount: 0,
        categories: [
          { category: 'data_api_page', count: 18 },
          { category: 'form_page', count: 5 },
        ],
      },
    });

    const mockRefresh = vi.fn().mockResolvedValue({
      ok: false,
      error: 'Upstream timeout during manual refresh.',
    });

    render(
      <ControlledWidget
        hostname="testingurl.dev"
        onDiscoverWebsite={mockDiscover}
        onRefreshWebsite={mockRefresh}
      />,
    );

    await user.click(screen.getByTestId('floating-launcher-button'));

    await waitFor(() => {
      expect(screen.getByTestId('intelligence-empty-state')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Discover website' }));

    await waitFor(() => {
      expect(screen.getByTestId('discovered-pages-count')).toHaveTextContent('42');
    });
    expect(screen.getByTestId('discovery-status-label')).toHaveTextContent('Cached (Valid)');
    expect(screen.getByTestId('page-categories-list')).toHaveTextContent('data api page');

    await user.click(screen.getByRole('button', { name: 'Refresh discovery' }));
    await waitFor(() => {
      expect(screen.getByTestId('intelligence-error-alert')).toHaveTextContent(
        'Upstream timeout during manual refresh.',
      );
    });
  });

  it('handles backend/network errors gracefully without crashing and keeps input intact', async () => {
    const user = userEvent.setup();
    const failingSend = vi.fn().mockResolvedValue({
      ok: false,
      error: 'Unable to reach the WebIntentOS backend.',
    });

    render(<ControlledWidget hostname="www.testingurl.dev" onSendMessage={failingSend} />);

    await user.click(screen.getByTestId('floating-launcher-button'));
    await user.type(screen.getByRole('textbox'), 'Compare available products.');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(screen.getByTestId('backend-error-alert')).toBeInTheDocument();
    });
    expect(screen.getByTestId('backend-error-alert')).toHaveTextContent(
      'Unable to reach the WebIntentOS backend.',
    );
    expect(screen.getByRole('textbox')).toHaveValue('Compare available products.');
  });

  it('renders TestingURL.dev prompts dynamically from discovered website categories', async () => {
    const user = userEvent.setup();
    const discoveredStatusMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        domain: 'testingurl.dev',
        discoveryCompleted: true,
        lastCrawledAt: '2026-12-05T07:00:00.000Z',
        totalPages: 180,
        cacheStatus: 'valid',
        cacheExpiresAt: '2026-12-05T08:00:00.000Z',
        categories: [
          { category: 'pagination_page', count: 4 },
          { category: 'data_api_page', count: 55 },
          { category: 'form_page', count: 6 },
          { category: 'category_listing', count: 6 },
        ],
        elementsCount: 30,
      },
    });

    render(
      <ControlledWidget
        hostname="testingurl.dev"
        onFetchWebsiteStatus={discoveredStatusMock}
      />,
    );

    await user.click(screen.getByTestId('floating-launcher-button'));

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Find pagination test pages.' }),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole('button', { name: 'Search for HTTP & Networking test pages.' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Navigate to form testing pages.' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Browse ecommerce product categories.' }),
    ).toBeInTheDocument();
  });

  it('displays Coming Soon interface on unsupported websites such as www.google.com', async () => {
    const user = userEvent.setup();
    render(<ControlledWidget hostname="www.google.com" />);

    await user.click(screen.getByTestId('floating-launcher-button'));

    const panel = screen.getByTestId('unsupported-site-panel');
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveTextContent('WebIntentOS');
    expect(panel).toHaveTextContent(UNSUPPORTED_SITE_COPY.heading);
    expect(panel).toHaveTextContent(UNSUPPORTED_SITE_COPY.subheading);
    expect(screen.getByTestId('coming-soon-badge')).toHaveTextContent(
      UNSUPPORTED_SITE_COPY.statusLabel,
    );

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('unsupported-site-panel')).not.toBeInTheDocument();
  });

  it('preserves category target URL and original request across Navigate & Inspect approval and resume', async () => {
    const user = userEvent.setup();
    const originalLocation = window.location;
    const originalChrome = (globalThis as { chrome?: unknown }).chrome;
    const storageMap: Record<string, unknown> = {};

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { id: 'test-ext-id' },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: storageMap[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(storageMap, items);
          }),
          remove: vi.fn(async (key: string) => {
            delete storageMap[key];
          }),
        },
      },
    };

    try {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: {
          href: 'https://testingurl.dev/',
          protocol: 'https:',
          hostname: 'testingurl.dev',
          pathname: '/',
          search: '',
        },
      });

      const originalPrompt = 'Extract product names and prices from Laptops under $500.';
      const navigateMock = vi.fn();
      const sendDomInspectionMock = vi.fn().mockResolvedValue({
        ok: true,
        data: {
          domain: 'testingurl.dev',
          pageUrl: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
          pageId: 12,
          elementsSaved: 2,
          fingerprint: 'fp-laptops',
          inspectedAt: '2026-12-05T07:05:00.000Z',
        },
      });

      const interpretMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          data: {
            intent: {
              category: 'extract_information',
              searchQuery: 'Laptops',
              entities: ['laptops'],
              targetPage: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
              targetPageCategory: 'category_listing',
              priceConstraints: { currency: 'USD', minPrice: null, maxPrice: 500 },
              filters: [{ field: 'category', operator: 'equals', value: 'Laptops' }],
              sorting: null,
              requiredInformation: ['product_name', 'product_price'],
              expectedOutcome: 'Extract product names and prices from Laptops.',
              missingInformation: ['dom_inspection'],
              confidence: 0.92,
            },
            workflow: {
              id: 'wf-laptops-inspect',
              intentCategory: 'extract_information',
              targetPage: {
                url: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
                path: '/scraping/ecommerce/category/laptops',
                title: 'Laptops',
                pageType: 'category_listing',
              },
              requiredActions: [],
              expectedOutcome: 'Inspect Laptops category page.',
              clarificationRequired:
                'Live DOM selectors for Laptops have not been inspected yet.',
              status: 'clarification_required',
              executed: false,
            },
            clarification: {
              question: 'Live DOM selectors for Laptops have not been inspected yet.',
              missingFields: ['dom_inspection'],
              actionRequired: {
                type: 'navigate_and_inspect',
                targetUrl: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
                targetPageTitle: 'Laptops',
                originalMessage: originalPrompt,
              },
            },
            validation: {
              valid: false,
              groundedPages: [],
              groundedSelectors: [],
              reasons: ['Live DOM selectors for Laptops have not been inspected yet.'],
              safetyChecksPassed: true,
              errors: [],
              warnings: [],
            },
            websiteContextSummary: {
              domain: 'testingurl.dev',
              discoveryCompleted: true,
              totalPages: 180,
              relevantPages: [
                {
                  url: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
                  path: '/scraping/ecommerce/category/laptops',
                  title: 'Laptops',
                  pageType: 'category_listing',
                },
              ],
              relevantElements: [],
            },
            phaseNotice: PHASE_4_NOTICE,
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          data: {
            intent: {
              category: 'extract_information',
              searchQuery: 'Laptops',
              entities: ['laptops'],
              targetPage: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
              targetPageCategory: 'category_listing',
              priceConstraints: { currency: 'USD', minPrice: null, maxPrice: 500 },
              filters: [{ field: 'category', operator: 'equals', value: 'Laptops' }],
              sorting: null,
              requiredInformation: ['product_name', 'product_price'],
              expectedOutcome: 'Extract product names and prices from Laptops under $500.',
              missingInformation: [],
              confidence: 0.96,
            },
            workflow: {
              id: 'wf-laptops-ready',
              intentCategory: 'extract_information',
              targetPage: {
                url: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
                path: '/scraping/ecommerce/category/laptops',
                title: 'Laptops',
                pageType: 'category_listing',
              },
              requiredActions: [
                {
                  stepNumber: 1,
                  action: 'extract_data',
                  targetUrl: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
                  targetPageType: 'category_listing',
                  selector: '[data-product-id] h3',
                  description: 'Extract laptop product names.',
                  parameters: { field: 'product_name', maxPrice: 500 },
                },
              ],
              expectedOutcome: 'Extract laptop names and prices under $500.',
              clarificationRequired: null,
              status: 'validated',
              executed: false,
            },
            clarification: null,
            validation: {
              valid: true,
              groundedPages: ['https://testingurl.dev/scraping/ecommerce/category/laptops'],
              groundedSelectors: ['[data-product-id] h3'],
              reasons: [],
              safetyChecksPassed: true,
              errors: [],
              warnings: [],
            },
            websiteContextSummary: {
              domain: 'testingurl.dev',
              discoveryCompleted: true,
              totalPages: 180,
              relevantPages: [
                {
                  url: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
                  path: '/scraping/ecommerce/category/laptops',
                  title: 'Laptops',
                  pageType: 'category_listing',
                },
              ],
              relevantElements: [
                {
                  pageUrl: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
                  elementType: 'product_name',
                  accessibleName: 'Vertex Air Laptop 107',
                  text: 'Vertex Air Laptop 107',
                  selector: '[data-product-id] h3',
                },
              ],
            },
            phaseNotice: PHASE_4_NOTICE,
          },
        });

      const firstRender = render(
        <ControlledWidget
          hostname="testingurl.dev"
          onInterpretIntent={interpretMock}
          onNavigateToUrl={navigateMock}
        />,
      );

      await user.click(screen.getByTestId('floating-launcher-button'));
      await user.type(screen.getByRole('textbox'), originalPrompt);
      await user.click(screen.getByRole('button', { name: /send/i }));

      const approveButton = await screen.findByTestId('approve-inspect-button');
      expect(approveButton).toBeInTheDocument();
      expect(screen.getByTestId('workflow-plan-card')).toHaveTextContent(
        '/scraping/ecommerce/category/laptops',
      );

      await user.click(approveButton);

      await waitFor(() => {
        expect(navigateMock).toHaveBeenCalledWith(
          'https://testingurl.dev/scraping/ecommerce/category/laptops',
        );
      });

      firstRender.unmount();

      // Simulate landing on the Laptops category page after navigation
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: {
          href: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
          protocol: 'https:',
          hostname: 'testingurl.dev',
          pathname: '/scraping/ecommerce/category/laptops',
          search: '',
        },
      });

      document.body.innerHTML = `
        <main>
          <h1>Laptops</h1>
          <a class="card" href="/scraping/ecommerce/product/1" data-product-id="1">
            <h3>Vertex Air Laptop 107</h3>
            <p>$86.00 · 4.5 stars</p>
          </a>
        </main>
      `;

      render(
        <ControlledWidget
          hostname="testingurl.dev"
          initialOpen
          onInterpretIntent={interpretMock}
          onSendDomInspection={sendDomInspectionMock}
        />,
      );

      await waitFor(() => {
        expect(sendDomInspectionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            url: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
          }),
        );
      });

      await waitFor(() => {
        expect(interpretMock).toHaveBeenLastCalledWith(
          originalPrompt,
          'testingurl.dev',
          'https://testingurl.dev/scraping/ecommerce/category/laptops',
        );
      });

      expect(await screen.findByTestId('workflow-status-badge')).toHaveTextContent(
        'Workflow validated',
      );
      expect(screen.getByTestId('workflow-plan-card')).toHaveTextContent(
        '/scraping/ecommerce/category/laptops',
      );
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
      (globalThis as { chrome?: unknown }).chrome = originalChrome;
    }
  });
});
