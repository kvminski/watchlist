# Watchlist

**[Visit Watchlist.pl](https://watchlist.pl)**

**No streaming, just discovery.** Watchlist is a personal, non-commercial TV series discovery project. I built it to gain practical experience in full-stack development, software quality assurance, AI-assisted engineering and running an application in production. My background in technical support shaped the focus on reproducible problems, clear acceptance criteria and behavior I could verify.

## What you can explore

- Seven curated rankings with custom Watchlist Scores and shareable, paginated lists.
- Search across ranked and unranked series, with live suggestions and accent-insensitive matching of displayed and original titles.
- Series details, TMDB ratings, season posters and expandable, text-only episode lists.
- A responsive poster-first interface with keyboard navigation, visible focus and support for reduced motion.

The verified production catalogue contains **3,830 series**, **13,584 seasons**, **268,191 episodes**, **19,299 artwork files** and **3,154 ranking positions**. Watchlist is free to use.

## Technology and architecture

| Technology | Role in Watchlist |
| --- | --- |
| React, React Router, Vite, CSS and Lato | Build the browser interface, handle navigation and search URLs, and present responsive layouts with locally served fonts. |
| Node.js, Express and node-postgres | Expose the same-origin API, validate requests and query the database. |
| PostgreSQL with ICU | Store the relational catalogue and support Unicode-aware title search. |
| Docker Compose, Git and ESLint | Provide a local PostgreSQL environment, track reviewed changes and check JavaScript quality. |
| Vitest, React Testing Library, V8 coverage and the Node.js test runner | Exercise frontend interactions, API contracts and backend regressions, and measure frontend test coverage. |
| Linux, Nginx, systemd and Cloudflare | Host the application, proxy requests to the API, manage services, and provide public DNS and HTTPS with authenticated origin connectivity. |

The browser uses the Express API for rankings, search and series details. The API reads from PostgreSQL and serves stored artwork. TMDB supplies metadata, ratings and artwork. Normal browsing uses the catalogue already stored on the server.

## AI-assisted development

I used AI to break down work, explore designs, draft code and tests, and diagnose failures. I defined requirements and acceptance criteria, reviewed generated changes, and corrected assumptions when the application, browser or logs showed different behavior. I kept project context and decisions in structured notes so work could resume without repeating reviews. Important engineering and production decisions required my approval and verification.

## Quality assurance

I turned requirements into acceptance criteria and tested normal use, invalid inputs and edge cases. Search tests covered Unicode title matching and pagination. Ranking verification compared exact ordering and scores, while catalogue fingerprints and artwork checksums verified that a restore preserved the expected data. Automated regression suites complemented manual Firefox checks for responsive layouts, keyboard use and normal browsing.

The verified release checkpoint passed **326 frontend tests**, **91 API tests** and **89 backend and deployment regressions**, plus isolated PostgreSQL search and deployment fixtures. Frontend coverage at that checkpoint was **99.45% statements, 95.86% branches, 100% functions and 99.59% lines**. During public acceptance, normal browsing exposed an overly restrictive rate limit. I used the Nginx logs to identify it and repeated browser acceptance after the correction.

## Production deployment

Moving Watchlist to a Linux VPS involved preparing the runtime, restoring PostgreSQL, verifying the artwork, and setting up Nginx and systemd. I registered and configured the domain, migrated DNS to Cloudflare and set up HTTPS with authenticated origin connectivity. I rehearsed restoration, backup recovery and rollback locally, then verified the private and public application on the deployed infrastructure. The work included least-privilege configuration and sequencing maintenance to fit the server's memory budget.

## What I learned

- How browser state, routing, API contracts and relational data fit together, and how to verify that imports preserve the data those features depend on.
- How to turn an interface design into testable responsive and accessibility requirements, and use regressions and browser evidence to guide changes.
- How to review AI-assisted work, document technical decisions and assess the risks of changes to a running service.
- How Linux service management, DNS, HTTPS, resource limits and a verified rollback affect the reliability of a real deployment.

The repository is a portfolio and source-code reference. The [search design](src/api/search.md) and [release design](src/deployment/README.md) describe two parts of the engineering work.

## Data and acknowledgements

[TMDB](https://www.themoviedb.org/) supplies the metadata, ratings and artwork. Thank you to the TMDB team and its global community of contributors. TMDB data and artwork remain subject to the applicable terms.

This product uses the TMDB API but is not endorsed or certified by TMDB.
