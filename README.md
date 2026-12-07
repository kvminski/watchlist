# Watchlist

**Live application:** [watchlist.pl](https://watchlist.pl)

**No streaming, just discovery.** Watchlist is a personal, non-commercial TV series discovery and software quality assurance portfolio project, publicly deployed on a Linux VPS. It is free to use and has no subscriptions or payments.

The project grew out of my background in technical support and my interest in finding television worth watching. I use it to develop hands-on skills in test design, accessibility, API and database verification, and release engineering. I use AI-assisted development and validate the results through local tests and browser checks.

## Features

- Seven curated TV series rankings with custom Watchlist Scores, shareable URLs and pagination.
- TMDB community ratings and vote counts, series details, season posters, and expandable text-only episode lists.
- Search across ranked and unranked titles, with live suggestions and case-insensitive, accent-insensitive matching of displayed and original titles.
- A responsive poster-first interface with locally served artwork, keyboard navigation, visible focus, and descriptive browser tab titles.

## Catalogue at the verified release checkpoint

| Catalogue measure | Total |
| --- | ---: |
| TV series | 3,830 |
| Seasons | 13,584 |
| Episodes | 268,191 |
| Retained artwork files | 19,299 |
| Curated rankings | 7 |
| Verified ranking positions | 3,154 |

## Technology

| Layer | Tools |
| --- | --- |
| Frontend | React 19, React Router 7, Vite 8, CSS and Lato |
| API and database | Node.js 24, Express 5, node-postgres and PostgreSQL 17 |
| QA and development | Node.js test runner, Vitest, React Testing Library, V8 coverage, ESLint, Firefox and Docker Compose |
| Production | Linux VPS, Nginx, systemd, Cloudflare DNS and HTTPS, checksum-verified incremental releases |

## Architecture and security

The React app uses a same-origin Express API. Express reads series, seasons, episodes and ratings from the local PostgreSQL catalogue and serves downloaded artwork from local storage. TMDB supplies metadata, ratings and artwork. Browsing and searching use data already stored on the production server. Catalogue maintenance runs manually on the development workstation, and the production runtime uses a separately prepared catalogue export, content-addressed artwork and a minimal ranking projection.

The runtime uses a least-privilege, read-only PostgreSQL role and separate maintenance credentials. API controls include parameterized SQL, request validation, bounded queries, rate limits and HTTP security headers. Cloudflare manages DNS and proxies public HTTPS to an authenticated origin. Nginx serves the frontend and proxies API requests to Express on loopback. systemd manages the production services. Nginx rate limits keep request bursts within a bounded resource budget. Release files and recovery data are kept outside the public web root. See the [local search API reference](src/api/search.md) and [incremental release design](src/deployment/README.md).

## Local development

Use Node.js 24, npm and PostgreSQL 17 with ICU support. The repository provides source code, schema migrations and a sanitized configuration example. A populated app requires a separately provisioned, authorized catalogue, matching artwork and a validated private ranking snapshot. These are excluded from Git.

Install the locked dependencies from the repository root:

```bash
npm ci
npm --prefix frontend ci
```

For initial setup, use `.env.example` as a template for an ignored local configuration. Configure the read-only runtime login and point `WATCHLIST_TMDB_SNAPSHOT_FILE` at a separately supplied snapshot. Docker Compose can provide a local PostgreSQL server. Start the API and frontend in separate terminals after provisioning the database and application data:

```bash
npm run dev:api
npm --prefix frontend run dev
```

Open `http://127.0.0.1:5173`. Both development services bind to loopback. The frontend build and mocked tests run without the private catalogue or provider credentials.

## Quality assurance

| Check | Command |
| --- | --- |
| API contracts, request validation, and security regressions | `npm run test:api` |
| Import batching, retry and checkpoint recovery with mocked providers | `npm run test:tmdb:batch` |
| Search and deployment regression fixtures | See the [search](src/api/search.md) and [deployment](src/deployment/README.md) documentation |
| Frontend components, keyboard interactions, cancellation, and coverage | `npm --prefix frontend run test:coverage` |
| Frontend lint and production build | `npm --prefix frontend run lint` and `npm --prefix frontend run build` |

PostgreSQL integration tests use isolated fixtures for Unicode search, catalogue writes, privilege boundaries and transactional rollback. Manual Firefox checks exercise real local catalogue data, responsive layouts, keyboard focus, navigation and zero outbound metadata requests.

The release checkpoint passed **326 frontend tests**, **91 API tests**, **89 backend and deployment regressions**, and isolated PostgreSQL search and deployment fixtures. Frontend coverage was **99.45% statements, 95.86% branches, 100% functions and 99.59% lines**. The project requires at least 95% statements, branches and lines, and 100% functions. The production build and lint also passed.

## Deployment status

Watchlist is live at [watchlist.pl](https://watchlist.pl) without a sign-in. Production work included configuring the custom domain, migrating DNS from OVH to Cloudflare, provisioning TLS and origin authentication, restoring PostgreSQL, verifying local artwork, and validating the deployment in a resource-constrained environment. The release workflow uses reproducible artifacts, checksum checks and a documented rollback path.

Private HTTPS acceptance preceded the public launch. Public browser acceptance passed after tuning request limits for ordinary navigation and artwork loading. Cloudflare crawler controls and a dedicated robots.txt are in place. DNSSEC restoration, certificate renewal planning, domain renewal review, automatic service startup verification and final operational documentation remain open.

## Data sources and attribution

[TMDB](https://www.themoviedb.org/) supplies the active metadata, ratings and artwork. Thank you to the TMDB team and its global community of contributors. This product uses the TMDB API but is not endorsed or certified by TMDB. TMDB data and artwork remain subject to the applicable terms.
