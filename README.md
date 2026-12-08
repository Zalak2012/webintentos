# WebIntentOS --- Intent-Based Web Navigation

> Turn user goals into validated, executable browser workflows.

WebIntentOS is a Chrome extension and Cloudflare Workers-powered system
that helps users interact with supported websites through
natural-language instructions. It interprets a request, builds a
workflow, validates it against discovered website information, executes
permitted browser actions, verifies the resulting page state, and
records an auditable execution history.

## Problem Statement

Websites are organized around pages, menus, forms, and filters, while
users think in terms of goals:

-   "I need to compare these three products."
-   "Find why this payment failed."
-   "Prepare this report using last month's data."

Traditional interaction often requires users to navigate menus, search,
filter, move between pages, and collect or export results. WebIntentOS
aims to translate a user's goal into the shortest valid sequence of
website interactions.

## Solution

WebIntentOS is designed to be more than a chatbot overlay. It interacts
with the actual website through a Chrome extension and verifies changes
against the live browser state.

``` text
User Goal
   ↓
Intent Interpretation
   ↓
Website Context & DOM Intelligence
   ↓
Workflow Planning
   ↓
Permission / Grounding Validation
   ↓
User Approval
   ↓
Browser Workflow Execution
   ↓
State Verification
   ↓
Failure Handling & Recovery
   ↓
Auditable Execution History
```

## Key Capabilities

-   **Intent interpretation:** Understands the user's objective and
    identifies the requested action.
-   **Website intelligence:** Uses discovered pages, metadata, and DOM
    information to ground workflows.
-   **Workflow generation:** Converts an intent into structured browser
    actions.
-   **Grounding and validation:** Checks proposed target pages and
    selectors against discovered website information.
-   **User approval:** Presents a workflow for review before execution
    where required.
-   **Browser execution:** Performs supported navigation, input,
    filtering, and extraction actions.
-   **State verification:** Checks the actual browser state and live DOM
    rather than trusting an API response alone.
-   **Failure handling:** Detects unsupported targets, missing elements,
    and failed steps; stops dependent steps when necessary.
-   **Audit history:** Records requests, workflow details, approvals,
    execution steps, verification results, errors, and recovery
    information.
-   **Consecutive instructions:** Supports new instructions without
    manually refreshing the website in tested workflows.

## Current Demonstration Scope

The initial supported demonstration website is
[TestingURL.dev](https://testingurl.dev/), a web-scraping and developer
sandbox.

Demonstrated workflows include:

-   Browsing ecommerce product categories.
-   Opening product categories such as laptops or headphones.
-   Extracting product names and prices.
-   Filtering products by a maximum price or a price range.
-   Searching for products by keyword.
-   Navigating supported pagination pages and extracting visible
    products.
-   Discovering and extracting information from HTTP and networking test
    pages.
-   Navigating to form-testing pages.
-   Detecting invalid or undiscovered targets and missing DOM selectors.
-   Recording successful and failed executions in local D1 during
    development.

**Scope note:** TestingURL.dev is the primary verified integration.
Support for other websites is not implied until each integration has
been implemented and tested. Some workflows and website structures may
require site-specific discovery or compatibility work.

## Technology Stack

  -----------------------------------------------------------------------
  Layer                               Technologies
  ----------------------------------- -----------------------------------
  Browser extension                   Chrome Extension Manifest V3

  Frontend / extension UI             React, Vite, TypeScript, Tailwind
                                      CSS

  Backend                             Cloudflare Workers, TypeScript

  AI                                  Cloudflare Workers AI

  Database                            Cloudflare D1 (SQLite)

  Website intelligence                Sitemap discovery, page metadata,
                                      DOM inspection

  Development tools                   Wrangler, Git, GitHub, VS Code
  -----------------------------------------------------------------------

## Architecture Overview

### Chrome Extension

The extension provides the WebIntentOS floating interface on supported
websites. It captures instructions, communicates with the backend,
presents workflow plans, and coordinates browser actions.

### Cloudflare Worker Backend

The backend receives requests, interprets intent, accesses website
context, generates structured workflows, validates them, and maintains
execution records.

### Website Intelligence

The discovery process gathers website information such as sitemap URLs,
page metadata, and inspected DOM elements. This information helps ground
generated workflows in known website structure.

### Workflow Planner and Validator

The planner turns the interpreted intent into ordered actions. The
validator checks whether target pages and selectors are supported by
discovered website records before execution.

### Browser Workflow Executor

The extension executes approved actions in the browser. Execution is
checked against the actual page state, including navigation and
extracted information.

### Verification, Recovery, and Audit

The system records step outcomes, verification results, errors, and
recovery attempts. Local development uses a D1 SQLite database through
Wrangler. A Cloudflare-hosted remote D1 database requires separate
configuration before deployment.

## Repository Structure

``` text
WebIntentOS/
├── backend/
│   ├── migrations/
│   ├── src/
│   ├── package.json
│   ├── tsconfig.json
│   └── wrangler.toml
├── public/
├── scripts/
├── src/
├── dist/                 # Generated extension/build output
├── package.json
├── tsconfig.json
├── vite.config.ts
└── README.md
```

Generated folders, files, or source modules may vary as the project
evolves.

## Getting Started

### Prerequisites

-   Node.js and npm
-   Google Chrome or a Chromium-based browser
-   A Cloudflare account for Workers AI and any remote deployment
-   Wrangler CLI (available through the backend project dependencies)

### 1. Clone the repository

``` bash
git clone <your-github-repository-url>
cd WebIntentOS
```

### 2. Install frontend / extension dependencies

``` bash
npm install
```

### 3. Install backend dependencies

``` bash
cd backend
npm install
```

### 4. Review configuration

Review `backend/wrangler.toml` and `backend/.env.example` (if present).
Configure required AI and application settings according to the project
configuration. Do not commit API tokens, secrets, or personal
credentials.

The project can use Wrangler's **local D1** database for local
development. Local D1 is separate from Cloudflare's remote D1 database.

### 5. Apply local database migrations

From the `backend/` directory:

``` bash
npx wrangler d1 migrations apply webintentos-db --local
```

The current development configuration uses the database name
`webintentos-db`. If you change the name in `wrangler.toml`, use the
updated name in this command.

### 6. Start the backend

From `backend/`:

``` bash
npm run dev
```

Wrangler commonly serves the local Worker at `http://localhost:8787`.
Use the address and port printed by your terminal if your configuration
differs.

### 7. Start the frontend development server

Open a second terminal at the repository root:

``` bash
npm run dev
```

Use the local URL printed by Vite. The configured development origin
should match the allowed origins in the backend configuration.

### 8. Build and load the Chrome extension

From the repository root:

``` bash
npm run build
```

Then:

1.  Open `chrome://extensions` in Chrome.
2.  Enable **Developer mode**.
3.  Select **Load unpacked**.
4.  Choose the generated extension directory (commonly `dist/`).
5.  Open TestingURL.dev and launch the WebIntentOS widget.

If the project uses a different extension build script or output
directory, follow the scripts and configuration in `package.json` and
`vite.config.ts`.

## Local D1 Audit Database

During local development, Wrangler stores the D1 SQLite database on the
developer's machine. Run these commands from `backend/`.

List tables:

``` bash
npx wrangler d1 execute webintentos-db --local --command "SELECT name FROM sqlite_master WHERE type='table';"
```

Inspect workflow execution columns:

``` bash
npx wrangler d1 execute webintentos-db --local --command "PRAGMA table_info('workflow_executions');"
```

View recent execution records:

``` bash
npx wrangler d1 execute webintentos-db --local --command "SELECT * FROM workflow_executions ORDER BY rowid DESC LIMIT 10;"
```

View failed or incomplete executions:

``` bash
npx wrangler d1 execute webintentos-db --local --command "SELECT id, original_request, status, error_message, recovery_attempts_json FROM workflow_executions WHERE status != 'Completed' OR error_message IS NOT NULL ORDER BY rowid DESC LIMIT 10;"
```

The audit migration adds fields for the original request, detected
intent, planned workflow, approvals, verification results, and recovery
attempts.

> **Local vs. remote:** Local D1 records do not automatically appear in
> the Cloudflare dashboard. To use remote D1, create a remote database,
> configure its real database ID in Wrangler, apply migrations remotely,
> and deploy the Worker. Do not use a placeholder database ID for remote
> deployment.

## Example User Instructions

Try these instructions on the currently supported TestingURL.dev
integration:

``` text
Browse ecommerce product categories.
```

``` text
Browse laptops.
```

``` text
Find laptops under $500.
```

``` text
Find laptops between $200 and $500.
```

``` text
Extract product names and prices from the current page.
```

``` text
Find pagination test pages.
```

``` text
Navigate to form testing pages.
```

The exact result depends on the current page, discovered website
context, and supported workflow actions. WebIntentOS should report when
a requested target cannot be validated rather than inventing a
successful result.

## Testing Checklist

Before demonstrating a workflow, verify:

-   [ ] Intent is interpreted correctly.
-   [ ] The planned target page and actions match the request.
-   [ ] Undiscovered pages or selectors are rejected or clarified.
-   [ ] User approval is respected.
-   [ ] Navigation reaches the intended URL.
-   [ ] Extracted information exists in the live DOM.
-   [ ] Filters return the correct items.
-   [ ] Failed steps are reported accurately.
-   [ ] Dependent steps stop after critical failures.
-   [ ] A new instruction can be submitted without refreshing the page.
-   [ ] Successful and failed executions appear in audit history.
-   [ ] Local D1 contains the expected execution records.

Run the project's configured checks from the relevant package directory.
For example:

``` bash
# Backend
cd backend
npm run typecheck
npm test
```

``` bash
# Frontend (from repository root)
npm run build
npm test
```

If a script is not defined in the relevant `package.json`, use the
scripts actually available in that package.

## Safety and Design Principles

-   **Grounded actions:** Workflows should use discovered pages and
    inspected elements instead of invented selectors.
-   **Explicit approval:** Actions should follow the project's approval
    and permission-validation flow.
-   **Verified outcomes:** An API response alone is not proof that a
    browser action succeeded.
-   **Honest failure reporting:** Failed, pending, or cancelled work
    must not be presented as completed.
-   **Minimal execution:** Construct the shortest valid workflow that
    satisfies the user's goal.
-   **Auditable behavior:** Preserve a record of what was requested,
    planned, approved, executed, and verified.

## Current Limitations

-   TestingURL.dev is the primary supported and tested website.
-   Other website integrations require additional discovery,
    compatibility checks, and testing.
-   Website-specific DOM changes can affect selectors and workflows.
-   Remote Cloudflare D1 and production deployment require separate
    configuration; local D1 development does not imply remote
    deployment.
-   Workflows requiring authentication, sensitive actions, or
    unsupported website behavior may need additional permission checks
    or may be unavailable.

## Roadmap

-   [x] Chrome extension interface and website detection foundation
-   [x] Cloudflare Worker backend foundation
-   [x] Website discovery and DOM intelligence foundation
-   [x] Intent interpretation and workflow planning
-   [x] Grounding and workflow validation
-   [x] Browser workflow execution for supported TestingURL.dev
    scenarios
-   [x] Execution verification and audit-history foundation
-   [ ] Further runtime recovery and regression testing
-   [ ] Additional website integrations
-   [ ] Remote D1 configuration and production deployment

## Contributing

Contributions and suggestions are welcome.

1.  Fork the repository.
2.  Create a feature branch.
3.  Make focused changes and add tests where appropriate.
4.  Verify that existing workflows still work.
5.  Open a pull request describing the change and its test results.

## License

Choose and add a license before publishing the repository publicly.
Until a license is added, do not assume that the project is open for
reuse under a particular license.

------------------------------------------------------------------------

**WebIntentOS --- From user intent to verified web actions.**
