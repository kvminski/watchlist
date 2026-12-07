# Catalogue search design

Watchlist searches displayed and original series titles using a shared Express endpoint for header suggestions and full results. PostgreSQL handles Unicode case conversion with ICU, decomposition, combining-mark removal and explicit mappings for characters such as Ł. Partial matching uses literal substrings, so percent and underscore are ordinary characters.

Exact displayed titles precede exact original titles, followed by prefix and substring matches. Normalized titles and canonical TMDB IDs break ties. Distinct series with the same title remain separate. Results are paginated and poster metadata comes from the same local catalogue as series details.

Header suggestions debounce input and cancel stale requests. The results page preserves the query and page in the URL. Keyboard support, empty results and errors were part of the browser and frontend test coverage. An isolated PostgreSQL fixture verified Unicode matching, relevance, literal wildcard characters and catalogue exclusions.
