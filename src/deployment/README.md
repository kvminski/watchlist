# Incremental release design

Watchlist runs on a Linux VPS with Nginx, systemd and a PostgreSQL catalogue. Development, catalogue maintenance, builds and backup verification take place on the workstation. The release design separates the application bundle, catalogue changes, artwork and ranking projection, so an update can be reviewed for scope before it reaches production.

Release manifests and compact target receipts bind approved changes to file checksums and catalogue fingerprints. The deployer compares the expected and actual target states, validates new artwork before linking it to catalogue records, and checks catalogue changes within a PostgreSQL transaction. Releases that change only browser assets can switch application versions independently of the API process.

Application files and database transactions have separate failure boundaries. A pending journal records an interrupted update for review. The previous application release is retained for rollback, and a database change requires its own recovery decision. The isolated production rehearsal verified restoration, backup recovery, static apply, replay and rollback under a 1 GiB memory cap with no swap.
