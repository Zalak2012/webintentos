import type { PageCategory, PageClassificationResult } from '../types';

export interface ClassificationInput {
  path: string;
  title?: string | null;
  description?: string | null;
  h1?: string | null;
  httpStatus?: number | null;
}

interface ClassificationCandidate {
  category: PageCategory;
  score: number;
  reasons: string[];
}

/**
 * Classifies a website page using available URL structure and extracted metadata.
 * Falls back to "unknown" when available evidence has low confidence.
 */
export function classifyPage(input: ClassificationInput): PageClassificationResult {
  const normalizedPath = (input.path.split('?')[0] || '/').toLowerCase();
  const metadataText = [input.title, input.h1, input.description]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(' ')
    .toLowerCase();

  if (normalizedPath === '/' || normalizedPath === '') {
    const reasons = ['URL path is root "/"'];
    if (metadataText) {
      reasons.push('page metadata present');
    }
    return {
      pageType: 'homepage',
      confidence: metadataText ? 0.98 : 0.92,
      reason: reasons.join(' and '),
    };
  }

  const candidates: ClassificationCandidate[] = [];

  const addCandidate = (category: PageCategory, points: number, reason: string) => {
    const existing = candidates.find((c) => c.category === category);
    if (existing) {
      existing.score += points;
      existing.reasons.push(reason);
    } else {
      candidates.push({ category, score: points, reasons: [reason] });
    }
  };

  // Login
  if (/\/(login|signin|sign-in|auth\/login)(\/|$)/.test(normalizedPath)) {
    addCandidate('login_page', 0.65, `URL path "${normalizedPath}" indicates login`);
  }
  if (/\b(log in|login|sign in)\b/.test(metadataText)) {
    addCandidate('login_page', 0.3, 'metadata references login/sign-in');
  }

  // Registration
  if (/\/(register|signup|sign-up|create-account)(\/|$)/.test(normalizedPath)) {
    addCandidate('registration_page', 0.65, `URL path "${normalizedPath}" indicates registration`);
  }
  if (/\b(register|sign up|create account)\b/.test(metadataText)) {
    addCandidate('registration_page', 0.3, 'metadata references registration/signup');
  }

  // Product detail
  if (
    /\/product(s)?\/[^/]+/.test(normalizedPath) ||
    /\/structured-data\/product-/.test(normalizedPath)
  ) {
    addCandidate('product_detail', 0.65, `URL path "${normalizedPath}" matches product detail`);
  }
  if (/\b(add to cart|sku|price|product reviews|product)\b/.test(metadataText)) {
    addCandidate('product_detail', 0.25, 'metadata describes product details');
  }

  // Category listing
  if (
    /\/category\/[^/]+/.test(normalizedPath) ||
    /\/(ecommerce|collection|catalog|categories)(\/|$)/.test(normalizedPath)
  ) {
    addCandidate('category_listing', 0.65, `URL path "${normalizedPath}" matches category/listing`);
  }
  if (/\b(collection|category|products|catalog|itemlist)\b/.test(metadataText)) {
    addCandidate('category_listing', 0.25, 'metadata describes product listing/category');
  }

  // Search
  if (/\/search(\/|$)/.test(normalizedPath)) {
    addCandidate('search_page', 0.65, `URL path "${normalizedPath}" indicates search`);
  }
  if (/\b(search results|search products|search query)\b/.test(metadataText)) {
    addCandidate('search_page', 0.25, 'metadata references search');
  }

  // Pagination
  if (/\/(pagination|load-more|infinite-scroll)(\/|$)/.test(normalizedPath)) {
    addCandidate('pagination_page', 0.7, `URL path "${normalizedPath}" indicates pagination`);
  }
  if (/\b(pagination|page \d+|load more|infinite scroll|offset)\b/.test(metadataText)) {
    addCandidate('pagination_page', 0.25, 'metadata describes pagination');
  }

  // Form page
  if (/\/(forms|contact)(\/|$)/.test(normalizedPath)) {
    addCandidate('form_page', 0.65, `URL path "${normalizedPath}" indicates a form/contact page`);
  }
  if (/\b(form|multi-step|file upload|contact|submit)\b/.test(metadataText)) {
    addCandidate('form_page', 0.25, 'metadata references forms/submission');
  }

  // Data / API testing page
  if (
    /^\/(http|mock-data|generator|ai)(\/|$)/.test(normalizedPath) ||
    /\/(structured-data|tables|json-ld|microdata|datalayer)(\/|$)/.test(normalizedPath)
  ) {
    addCandidate('data_api_page', 0.6, `URL path "${normalizedPath}" indicates data/API test page`);
  }
  if (/\b(api|json|mock data|generator|http|table|structured data)\b/.test(metadataText)) {
    addCandidate('data_api_page', 0.25, 'metadata describes data, tables, or API testing');
  }

  // Documentation page
  if (/\/(docs|documentation|guide|help|faq)(\/|$)/.test(normalizedPath)) {
    addCandidate('documentation_page', 0.65, `URL path "${normalizedPath}" indicates documentation/FAQ`);
  }
  if (/\b(documentation|guide|faq|reference)\b/.test(metadataText)) {
    addCandidate('documentation_page', 0.25, 'metadata references documentation/FAQ');
  }

  // If HTTP 404 or broken/ambiguous markup with low metadata signal, avoid overconfident guessing.
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];

  if (top && top.score >= 0.55) {
    return {
      pageType: top.category,
      confidence: Math.min(0.98, Number(top.score.toFixed(2))),
      reason: top.reasons.join(' and '),
    };
  }

  if (metadataText.length >= 20 && (input.httpStatus === null || (input.httpStatus ?? 200) < 400)) {
    return {
      pageType: 'other',
      confidence: 0.55,
      reason: 'Extracted page metadata is available, but URL/content does not match a specialized category',
    };
  }

  return {
    pageType: 'unknown',
    confidence: top ? Number(Math.min(0.45, top.score).toFixed(2)) : 0.25,
    reason:
      input.httpStatus && input.httpStatus >= 400
        ? `Page returned HTTP ${input.httpStatus} with insufficient evidence`
        : 'Insufficient URL and metadata signals to classify reliably',
  };
}
