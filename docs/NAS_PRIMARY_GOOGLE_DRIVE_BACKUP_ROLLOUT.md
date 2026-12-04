# NAS Primary + Google Drive Backup — rollout plan

## Status and safety boundary

This branch is a preparation branch. It does not switch production storage, migrate data, or change the running application. Do not merge/deploy until the NAS, database, Google Drive service account, and restore test are verified.

Production `main` remains unchanged. Existing Firestore remains the source of truth during preparation.

## Target topology

- Run the Express application on Synology Container Manager.
- Run PostgreSQL on the NAS in a separate container with a persistent bind-mounted directory on the Btrfs volume.
- Application writes go to PostgreSQL only after the migration cutover.
- Google Drive is a backup destination only, not a live database and not a write-through dependency.
- Keep the existing Firestore database read-only and intact for rollback until acceptance is signed off.

PostgreSQL is preferred over storing the live JSON database file on an SMB/NFS share: it provides transactions, unique constraints, row locking, and safe concurrent writes for the studio team.

## Data preservation and migration

The current code has two data paths:
1. The main business database in `server/db.ts`, persisted as a Firestore document with arrays such as NHANVIEN, CHAMCONG, LUONG, TAM_UNG, HOAHONG, QUAN_LY, settings and theme.
2. Inventory in `server/inventory.ts`, stored separately in Firestore subcollections `inventoryItems`, `inventoryEvents`, and `_counters`.

A migration must export and verify BOTH paths. Do not migrate only the main database document.

### Required migration sequence

1. Create a timestamped Firestore export and a separate application-level JSON export of the main database, inventory items, inventory events, and inventory counters.
2. Record counts and stable-ID checksums for each collection/table. Preserve original IDs, QR values, event timestamps, actor names, and legacy fields.
3. Import into a staging PostgreSQL database. Never overwrite or clear the Firestore source.
4. Compare per-table row counts, IDs, and checksums. Investigate every mismatch before proceeding.
5. Run the new application against staging and test login, staff, attendance, payroll, contracts, inventory, image links, and backup restore.
6. Schedule a short maintenance window. Pause writes, take a final delta export, import and verify the delta, then switch the application database connection.
7. Keep Firestore read-only for a defined rollback window. Rollback means switching the application back to Firestore; do not dual-write both databases.
8. Remove the old source only after explicit acceptance and a separately verified archival backup.

## PostgreSQL model

Use normalized tables for the current arrays and inventory:
- employees, attendance, payroll, salary_advances, commissions
- management_records, notifications, audit_logs, system_config, app_theme
- inventory_items, inventory_events, inventory_counters
- reservations/booking allocations, handover_sessions, handover_scans, exception_approvals

Retain a JSONB `legacy_payload` during migration where needed so fields not yet mapped are not discarded.

## Inventory identity and QR rules

- Each physical unit has a permanent UUID primary key and one unique, immutable QR code.
- The QR identifies exactly one physical item; never reuse a QR after deletion or disposal.
- Generate the human-readable code from a database sequence inside a transaction, with a unique constraint.
- A scan must resolve to exactly one active item. Unknown, duplicate, disposed, or inactive codes are rejected with a clear message.
- Keep a complete append-only event history. Do not hard-delete inventory records; use a retired/disposed state.

## Handover rules

A handover session is linked to a contract, customer, scheduled pickup/return, and responsible staff member.

- The expected item list is frozen when the handover session is opened.
- Staff scan every physical item individually.
- The server validates each QR, checks it belongs to the expected contract, and rejects duplicate scans.
- A handover cannot be finalized until every expected item is scanned and the scanned set exactly equals the expected set.
- Return scans also capture condition, missing/damaged status, timestamp, and staff actor.
- Persist each scan and the finalization in a database transaction. Client-side validation alone is not sufficient.

## Booking conflict rules

- Model each item's occupied interval using explicit start and end timestamps in Asia/Ho_Chi_Minh, stored as UTC.
- Use half-open intervals `[start, end)`; two bookings conflict when `existing.start < requested.end AND requested.start < existing.end`.
- Check conflicts on the server inside a transaction, then enforce exclusion/locking at the database layer so simultaneous requests cannot both reserve the same item.
- Default outcome is a hard block. No employee or ordinary manager UI may bypass it.
- Only the designated management role may create an exception approval. Require a non-empty reason, approver identity, timestamp, affected item/booking IDs, and audit event. An exception is not a silent overwrite and must remain visible in history.
- Do not allow an exception to erase the original booking or conflict record.

## Daily Google Drive backup

- Run a scheduled daily backup from the NAS application host.
- Back up a consistent PostgreSQL dump plus inventory images/metadata manifest and application configuration metadata (never plaintext secrets).
- Use a dated, unique folder/object name; retain multiple generations according to a documented retention policy.
- Verify upload size and checksum after upload. A successful API response alone is not enough.
- Alert the administrator on backup failure or missing daily backup.
- Perform a restore drill into a separate staging database before declaring backup operational.
- Store Google credentials in Synology secret/environment management, not in Git or database dumps.

## Required secrets and NAS details before runtime implementation

The actual NAS deployment cannot be performed from the repository alone. The administrator must configure privately:
- Synology DSM version and Container Manager availability.
- Btrfs volume and persistent data directory for PostgreSQL.
- NAS LAN address and chosen internal application/database ports.
- DNS/HTTPS and remote-access policy (do not expose PostgreSQL directly to the public internet).
- Google Drive service-account JSON and destination folder ID, shared with that service account.
- A verified existing Firestore export/backup and a maintenance window.

Never send passwords, private keys, or service-account JSON in chat or commit them to Git.

## Acceptance gates

- Legacy row counts and checksums match before and after migration.
- Existing login and all business modules work against NAS PostgreSQL.
- QR uniqueness is enforced by the database.
- Duplicate handover scans and incomplete handovers are blocked.
- Concurrent overlapping booking attempts result in exactly one success.
- A normal user cannot bypass a conflict.
- An authorized manager exception requires a reason and leaves an immutable audit trail.
- A daily Google Drive backup completes and a restore drill succeeds.
- Production remains on the previous database until every gate passes.
