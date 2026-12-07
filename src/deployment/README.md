# Manual incremental deployment, format 1

Development and catalogue maintenance remain on the authoritative local system. All commands are manually initiated. This tooling is an operator component and stays outside the production web root and application release allowlist. Initial restore, public HTTPS activation, scheduled maintenance and ranking changes are outside the incremental apply path. The live site at [watchlist.pl](https://watchlist.pl) serves the approved release through Nginx.

## Manifest and delta

The manifest records format 1, the release SHA-256 ID, previous accepted ID, source commit and SHA-256 of reviewed uncommitted changes, required Node.js 24 and PostgreSQL 17, catalogue contract `tmdb-catalogue-012-v1`, private publication classification, application and artwork path/size/hash inventories, table record hashes and a separate ranking file size/hash. The release ID hashes the content with sorted JSON object keys, excluding the ID itself. Per-table hashes use PostgreSQL 17 JSONB text under UTC, preserving complete records and explicit nulls. Artwork identity links preserve the authoritative bigint key as a string. Operational identities use canonical series, season, episode and content hash keys. Raw DB rows are included only for upserts in the private payload. Associations use existing foreign keys. A missing row means unchanged in a delta and proposed removal in the source comparison. Complete rows contain every column. A null value in a complete row clears that value where schema constraints allow it.

The local source manifest remains format 1. The target uses a compact format 2 receipt. It retains the full release ID and predecessor, reviewed source and runtime requirements, application file descriptors, private ranking descriptor, artwork inventory digest, and a count and SHA-256 for each catalogue table. The local computer holds the full manifests and prepares format 2 payloads. An approved payload digest binds both target receipts, row preconditions and file checksums. On the VPS, a PostgreSQL cursor validates the full before and after fingerprints in batches of 1,024 ordered keys and SHA-256 hashes. Only changed rows are read in full for recovery. The target can validate a bundle without the full catalogue manifest or artwork inventory.

The plan reports file and record differences, transfer bytes, restart and DB requirements, and blocked removal/ranking changes. Add the reported payload JSON bytes to staged file bytes for the actual bundle size. Application files removed from the next version remain in older release directories. Catalogue or artwork removals and any ranking change stop generation. All apply operations require a private manifest. That classification governs deployment artifact handling. Public browsing uses the approved application projection. Ranking-source changes require separate review.

## Prepare and plan locally

From the repository root, Bash examples below use private placeholders. The owner provisions PostgreSQL login settings using their existing local runtime configuration or standard PostgreSQL client settings. Paths to the reviewed production application build and allowlist are required, not the repository tree.

```bash
tool=src/deployment/cli.js
base=/path/to/private/accepted.json
next=/path/to/private/next.json
staging=/path/to/private/new-bundle
node --env-file=.env "$tool" snapshot --config /path/to/private/source-config.json --output "$next"
node "$tool" plan --base "$base" --next "$next" > /path/to/private/plan.json
node --env-file=.env "$tool" generate --base "$base" --next "$next" \
  --source /path/to/allowlisted/runtime --artwork /path/to/canonical/artwork --output "$staging"
node "$tool" validate --base "$base" --staging "$staging" --approve OWNER_REVIEWED_SHA256
```

Source config format:

```json
{
  "application": "/path/to/allowlisted/runtime",
  "allowlist": "/path/to/reviewed/allowlist.txt",
  "ranking": "/path/to/private/minimal-rankings.json",
  "previous": "ACCEPTED_DEPLOYMENT_SHA256",
  "source": {
    "commit": "REVIEWED_GIT_COMMIT",
    "changes": "SHA256_OF_REVIEWED_UNCOMMITTED_DIFF"
  }
}
```

For initial deployment, snapshot with `previous: null`, restore the complete approved catalogue in the isolated deployment rehearsal, verify baseline data, checksum-place the artwork and minimally projected ranking file, unpack the allowlisted app into `releases/<manifest-id>`, install the production dependency closure, and set `current` to that release. Create the compact receipt on the local computer and transfer the small output privately. Record it as target `accepted.json` only after successful health and integrity checks. An existing private rehearsal target with a full format 1 accepted manifest can be converted locally using its exact approved manifest after verifying its active release and database. Production apply does not silently convert old manifests.

```bash
node src/deployment/cli.js target-receipt --base /path/to/private/accepted-full.json \
  --output /path/to/private/accepted-target.json
```
The fixed catalogue remains authoritative locally.

For **frontend-only** changes, rebuild the compiled frontend in the reviewed allowlisted runtime and confirm the plan has no database, artwork or restart actions. For **backend** changes, replace the reviewed API files and check compatibility; use the explicit restart option only when the plan calls for it. For **dependency** changes, stage a reviewed store at `ROOT/dependencies/<sha256-of-package-lock>` containing the exact `package.json`, `package-lock.json` and an installed `node_modules/`. Install with `npm ci --omit=dev --ignore-scripts --no-audit --no-fund` using an approved dependency source. That separate operator action is not run by the deployment CLI. Frontend and backend releases can reuse this store if the lock is unchanged.

For **catalogue-only** changes, retain the accepted application and ranking inputs. Changes are generated with the read-only local connection, including when a metadata update clears an optional field. For **artwork** publication, use the same commands with the authoritative artwork path. Only new hash files are selected, and matching local/target content is reusable. Check the report before sending any bundle.

## Transfer and apply after approval

No SSH hostname, key path or credential is built into the tools. Provision the reviewed tools outside the served tree, with their own pinned Node runtime and PostgreSQL driver. The target must have a protected, administrator-managed `/etc/watchlist/deployment-target` containing the expected deployment DB name, independently of the unprivileged deploy account. Use a private staging directory and an SSH host key verified out of band. Transfer only the approved delta allowlist:

```bash
bash src/deployment/transfer.sh "$staging" deploy@VPS_HOST:/srv/watchlist/incoming/RELEASE "$base" OWNER_REVIEWED_SHA256
```

Rerun the same command after a break; rsync retains partial blocks and uses checksums. On the target, use the approved PostgreSQL settings with the restricted `watchlist_deployment_login`. The app runtime login remains read-only. The target role template grants only SELECT, INSERT and UPDATE to the five catalogue relations. The operator needs write access to the release/data and receipt directories, and an independent tightly scoped sudo policy for exactly `systemctl restart watchlist.service` when needed. No database or Nginx restart is part of an ordinary release.

```bash
node /opt/watchlist-deploy/src/deployment/cli.js status --root /srv/watchlist
node /opt/watchlist-deploy/src/deployment/cli.js apply --root /srv/watchlist \
  --target TARGET_DATABASE --staging /srv/watchlist/incoming/RELEASE \
  --health http://127.0.0.1:3000/api/health/db --approve OWNER_REVIEWED_SHA256
```

Append `--restart watchlist.service` only for an accepted backend/dependency change. Rehearse the target layout, permissions, dependency store, service policy and health gate before deployment. Static-only activation switches `current` atomically and needs no API restart. For catalogue updates a serializable PostgreSQL transaction checks the old full index, writes in dependency order, validates the resulting index and persists a recovery receipt before commit. Artwork is checksum-verified and placed before any database association. Database and filesystem operations are separate transactions. Stage disk space, WAL headroom and the approved pre-deployment recovery checkpoint before running apply.

## Failure and rollback

Corrupt or incomplete staging aborts before mutation. The target keeps the old manifest and application release, plus a durable pending journal once mutation begins. Stale or incompatible data, referential failures or a failed recovery receipt roll back the PostgreSQL transaction. A health or restart failure reselects the previous app and repeats the authorized service restart where necessary. If a database commit already succeeded, leave the pending journal and compare the actual full database index to both approved manifests before deciding whether to accept or prepare compensating changes. New content-addressed artwork may remain after a failed deployment. Do not remove it automatically. After an interrupted process, inspect pending state, any on-disk lock and actual application pointer before any recovery actions. Replays of accepted bundles are no-ops; ambiguous pending state blocks replay. A stale database, external writes or disk failures require operator reconciliation.

For a healthy, accepted **application-only** release, switch back to the retained application and manifest using its approved active ID:

```bash
node /opt/watchlist-deploy/src/deployment/cli.js rollback --root /srv/watchlist \
  --target TARGET_DATABASE --approve ACTIVE_DEPLOYMENT_SHA256 \
  --health http://127.0.0.1:3000/api/health/db
```

Add the same explicit restart option for backend/dependency rollback. For mixed/data changes, review the private row recovery receipt and prior backup. To revert edits use a reviewed compensating update or the separately rehearsed restore procedure. Apply and rollback do not delete catalogue records, artwork, old releases or recovery receipts.

## Catalogue origin publication gate

Acquisition, refresh and deployment reject explicit TMDB IN or TR origins. An active country cleanup also has a private versioned tombstone file at data/catalogue-origin-exclusions.json relative to the operator tools. Protect and provision the exact reviewed file before deriving a target receipt or applying changes. Target receipts bind its SHA-256 policy fingerprint, so an absent or different tombstone list cannot validate a cleaned receipt. The private operator policy is supplied separately from the runtime archive. Set `WATCHLIST_CATALOGUE_ORIGIN_POLICY_FILE` to its administrator-provisioned absolute path outside the release. Both the runtime and incremental operator tools can then use the same policy across release switches. An explicitly configured missing file blocks startup. Search also filters structured IN/TR origins. Restore and initial release assembly must use a clean accepted inventory. Missing origin data alone does not exclude a series. A refresh reporting a newly excluded origin records a review error and leaves the existing catalogue alone.

Active releases contain series posters, series backdrops and season posters. Deployment preparation and payload validation reject episode artwork associations and episode metadata containing the retired still path. Older artwork inventories remain recovery evidence. Regenerate serving packages from the current authoritative catalogue at the approved packaging checkpoint.

Historical ranking reproduction tools require a separately provisioned JSON file at `WATCHLIST_HISTORICAL_MEMBERSHIP_FILE` for curated Poland or Korea queries. The object has `bestOfPoland` and `koreanDramas` arrays of validated, distinct IMDb identifiers. Keep the file outside the source repository and runtime package. The operational TMDB reader consumes the approved frozen snapshot independently of this historical input.
