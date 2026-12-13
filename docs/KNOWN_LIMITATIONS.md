# Known Limitations

This document tracks known architectural boundaries and intentional trade-offs in the current implementation.

## 1. Concurrent Duplicate Detection on Customer & Contact Normalization (Warn-Only Trade-Off)
- **Behavior**: Duplicate detection checks normalized email (`emailNormalized`) and E.164 phone (`phoneNormalized`) across `Customer` and `Contact` rows inside the creation/update transaction. When a match exists and `allowDuplicate: true` is not supplied, the API returns `409 DUPLICATE_WARNING` with matching records.
- **Limitation**: Because normalized email and phone columns intentionally have **non-unique** indexes (duplicates warn rather than block), two simultaneous `POST /api/customers` (or `PATCH` / `POST .../contacts`) requests with identical email or phone numbers can both pass the duplicate check under `READ COMMITTED` before either commits.
- **Mitigation**: Customer `reference` numbers remain strictly unique and race-free via PostgreSQL `customer_reference_seq` (`nextval`), and `DUPLICATE_WARNING` catches sequential or post-commit duplicates cleanly.

## 2. Phone Normalization Default Region
- Local phone numbers without an international dialing prefix (e.g., `0771234567`) are parsed using `DEFAULT_PHONE_REGION` (configured as `LK`). Callers submitting international numbers outside that region must include an explicit E.164 country prefix (e.g., `+1...`, `+44...`).

## 3. Non-Atomic Queue List, Total & Status Counts Queries (`GET /api/requests`)
- **Behavior**: `GET /api/requests` runs `count`, paginated `findMany`, and `groupBy` (`statusCounts`) queries separately under PostgreSQL default `READ COMMITTED` isolation without wrapping all three in a `REPEATABLE READ` transaction.
- **Limitation**: If a request is created or transitioned concurrently between the `findMany`, `count`, and `groupBy` statements, `total`, the sum of `statusCounts` (when unfiltered by `status`), and the returned `items` slice can temporarily reflect adjacent snapshots.
- **Mitigation**: When no concurrent writes occur, all three queries apply the same filter predicates and time boundary. The shared clock reading prevents the overdue boundary from drifting between queries; it does not make the three queries a single database snapshot.
