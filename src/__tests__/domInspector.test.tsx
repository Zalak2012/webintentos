import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOT_HOST_ID } from '../config/constants';
import { inspectSupportedPageDom, observeSupportedDomChanges } from '../services/domInspector';

function setMockUrl(url: string) {
  const parsed = new URL(url);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      href: parsed.href,
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
    },
  });
}

describe('domInspector (Phase 3)', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    document.body.innerHTML = '';
    document.title = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('rejects unsupported domains without inspecting any page elements', () => {
    setMockUrl('https://www.google.com/search?q=test');
    document.body.innerHTML = '<button id="btn">Search</button><input name="q" value="secret" />';

    const report = inspectSupportedPageDom(document);
    expect(report).toBeNull();
  });

  it('inspects buttons, inputs without reading values, hidden elements, and excludes passwords & extension host', () => {
    setMockUrl('https://testingurl.dev/scraping/forms/basic');
    document.title = 'Basic Form';
    document.body.innerHTML = `
      <div id="${ROOT_HOST_ID}">
        <button id="ext-btn">Extension Internal</button>
      </div>
      <form id="search-form" action="/scraping/forms/basic" method="GET">
        <label for="query-input">Product query</label>
        <input id="query-input" name="q" type="search" placeholder="Search products" value="PRIVATE_USER_TYPED_TEXT" />
        <input id="pw-input" name="password" type="password" value="SuperSecret123" />
        <input id="csrf-input" name="csrf_token" type="hidden" value="abc-token" />
        <select id="category-select" name="category">
          <option value="laptops">Laptops</option>
        </select>
        <textarea id="notes-box" name="notes">PRIVATE_TEXTAREA_TEXT</textarea>
        <button id="submit-btn" type="submit">Search</button>
        <button id="hidden-btn" type="button" hidden>Hidden Action</button>
        <button id="disabled-btn" type="button" disabled>Disabled Action</button>
      </form>
      <nav aria-label="Pagination">
        <a href="/scraping/pagination/page/2" rel="next">Next</a>
      </nav>
    `;

    const report = inspectSupportedPageDom(document);
    expect(report).not.toBeNull();
    expect(report!.url).toBe('https://testingurl.dev/scraping/forms/basic');

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain('PRIVATE_USER_TYPED_TEXT');
    expect(serialized).not.toContain('SuperSecret123');
    expect(serialized).not.toContain('abc-token');
    expect(serialized).not.toContain('PRIVATE_TEXTAREA_TEXT');
    expect(serialized).not.toContain('ext-btn');
    expect(serialized).not.toContain('pw-input');
    expect(serialized).not.toContain('csrf-input');

    const submitBtn = report!.elements.find((e) => e.selector === '#submit-btn');
    expect(submitBtn).toMatchObject({
      tag: 'button',
      elementType: 'button',
      text: 'Search',
      accessibleName: 'Search',
      isVisible: true,
      isDisabled: false,
    });

    const hiddenBtn = report!.elements.find((e) => e.selector === '#hidden-btn');
    expect(hiddenBtn?.isVisible).toBe(false);

    const disabledBtn = report!.elements.find((e) => e.selector === '#disabled-btn');
    expect(disabledBtn?.isDisabled).toBe(true);

    const searchInput = report!.elements.find((e) => e.selector === '#query-input');
    expect(searchInput?.elementType).toBe('search');
    expect(searchInput?.accessibleName).toBe('Product query');

    const nextLink = report!.elements.find((e) => e.selector === 'a[rel="next"]');
    expect(nextLink?.elementType).toBe('pagination');
  });

  it('deduplicates significant DOM change notifications and ignores extension host mutations', async () => {
    vi.useFakeTimers();
    setMockUrl('https://www.testingurl.dev/');
    document.body.innerHTML = '<button id="initial">Go</button>';

    const onChange = vi.fn();
    const stop = observeSupportedDomChanges(onChange, document, 200);

    // Mutation inside extension host should be ignored
    const extHost = document.createElement('div');
    extHost.id = ROOT_HOST_ID;
    document.body.appendChild(extHost);
    const extChild = document.createElement('span');
    extHost.appendChild(extChild);
    await vi.advanceTimersByTimeAsync(300);
    expect(onChange).not.toHaveBeenCalled();

    // Real page DOM mutation triggers inspection once
    const newBtn = document.createElement('button');
    newBtn.id = 'dynamic-action';
    newBtn.textContent = 'Load More';
    document.body.appendChild(newBtn);

    await vi.advanceTimersByTimeAsync(250);
    expect(onChange).toHaveBeenCalledTimes(1);

    // Adding non-interactive div does not change fingerprint -> no duplicate call
    const plainDiv = document.createElement('div');
    plainDiv.textContent = 'Decor';
    document.body.appendChild(plainDiv);
    await vi.advanceTimersByTimeAsync(250);
    expect(onChange).toHaveBeenCalledTimes(1);

    stop();
  });

  it('discovers product_name and product_price selectors on TestingURL category listing DOM', () => {
    setMockUrl('https://testingurl.dev/scraping/ecommerce/category/laptops');
    document.title = 'Laptops · Web Scraping E-Commerce · TestingURL.dev';
    document.body.innerHTML = `
      <main>
        <h1>Laptops</h1>
        <div class="grid">
          <a class="card" href="/scraping/ecommerce/product/1" data-product-id="1">
            <h3>Vertex Air Laptop 107</h3>
            <p>$86.00 · 4.5 stars</p>
          </a>
          <a class="card" href="/scraping/ecommerce/product/2" data-product-id="2">
            <h3>NovaBook Pro 14</h3>
            <p>$499.00 · 4.8 stars</p>
          </a>
        </div>
      </main>
    `;

    const report = inspectSupportedPageDom();
    expect(report).not.toBeNull();
    expect(report?.url).toBe('https://testingurl.dev/scraping/ecommerce/category/laptops');

    const productNames = report?.elements.filter((el) => el.elementType === 'product_name');
    const productPrices = report?.elements.filter((el) => el.elementType === 'product_price');

    expect(productNames?.length).toBeGreaterThan(0);
    expect(productPrices?.length).toBeGreaterThan(0);
    expect(productNames?.[0]?.selector).toBe('[data-product-id] h3');
    expect(productNames?.[0]?.text).toBe('Vertex Air Laptop 107');
    expect(productPrices?.[0]?.selector).toBe('[data-product-id] p');
    expect(productPrices?.[0]?.text).toContain('$86.00');
  });
});
