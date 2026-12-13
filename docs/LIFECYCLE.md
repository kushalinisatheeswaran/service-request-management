# Service Request Lifecycle & State Transitions

Service requests follow a strictly sequential lifecycle enforced in `src/server/domain/lifecycle.ts` and persisted atomically inside `transitionRequestStatus` (`src/server/services/request.service.ts`) via `PATCH /api/requests/[id]/status` (plus technician field updates via `POST /api/requests/[id]/progress-notes`).

## Transition Table

| From | To | Allowed Actor | Required Input | Event Type | Timestamp Field Set |
| --- | --- | --- | --- | --- | --- |
| `NEW` | `TRIAGED` | `INTAKE` | `status: "TRIAGED"` (`expectedVersion` optional) | `TRIAGED` | `triagedAt` |
| `TRIAGED` | `ASSIGNED` | `COORDINATOR` | `status: "ASSIGNED"`, non-blank active technician `assignedStaffId` (`expectedVersion` optional) | `ASSIGNED` | `assignedAt` |
| `ASSIGNED` | `ASSIGNED` | `COORDINATOR` | `status: "ASSIGNED"`, different active technician `assignedStaffId` (`expectedVersion` optional) | `REASSIGNED` | `assignedAt` |
| `ASSIGNED` | `RESOLVED` | Assigned `TECHNICIAN` | `status: "RESOLVED"`, non-blank `resolutionNotes` (`expectedVersion` optional) | `RESOLVED` | `resolvedAt` |
| `RESOLVED` | `CLOSED` | `COORDINATOR` | `status: "CLOSED"`, persisted non-blank `resolutionNotes` (`expectedVersion` optional) | `CLOSED` | `closedAt` |

*Notes:*
- Requests are created in `NEW` (`CREATED` event, `createdAt` from injected `Clock`, `dueAt` from `calculateDueAt`). Direct `NEW → ASSIGNED` is disallowed (`409 INVALID_TRANSITION`).
- Progress notes (`POST /api/requests/[id]/progress-notes`) are allowed only for the currently assigned active `TECHNICIAN` while `status === "ASSIGNED"` with a non-blank trimmed `note` (`1–2000` chars), appending a `PROGRESS_NOTE` event and bumping `version` without changing `status`.

---

## Rejection Precedence & Error Codes

Checks run in the following precedence order:

1. **HTTP `401 UNAUTHENTICATED`**: Missing, invalid, or expired session token, or authenticated user is deactivated (`User.isActive === false` in PostgreSQL).
2. **HTTP `404 NOT_FOUND`**:
   - Request `id` does not exist.
   - Caller role is `TECHNICIAN` and `request.assignedStaffId !== caller.id` (checked before role/version/state checks so technicians never probe or discover requests assigned elsewhere).
3. **HTTP `403 FORBIDDEN`**:
   - Caller role is not permitted to perform the requested transition (`TRIAGED` requires `INTAKE`; `ASSIGNED` and `CLOSED` require `COORDINATOR`; `RESOLVED` and `POST /progress-notes` require `TECHNICIAN`).
4. **HTTP `409 VERSION_CONFLICT`**:
   - Provided `expectedVersion` does not equal the loaded `request.version`, or the atomic conditional `updateMany` (`WHERE id = ? AND version = ? AND status = ? AND assignedStaffId = ?`) matches 0 rows due to a concurrent update.
5. **HTTP `409 INVALID_TRANSITION`**:
   - Transition `(currentStatus → targetStatus)` is not in `VALID_TRANSITIONS` (including `NEW → ASSIGNED`, backward transitions, closing unresolved requests, or posting progress notes outside `ASSIGNED`).
6. **HTTP `422 VALIDATION_ERROR` / `422 RESOLUTION_NOTES_REQUIRED` / `422 TECHNICIAN_NOT_ELIGIBLE`**:
   - `422 VALIDATION_ERROR`: Unknown body fields, invalid enum/types, invalid `expectedVersion` (`< 1` or non-integer), missing/blank `assignedStaffId` on `ASSIGNED`, reassigning `ASSIGNED → ASSIGNED` to the same technician (no version bump, no event), or blank/oversized (`> 2000` chars) progress note.
   - `422 RESOLUTION_NOTES_REQUIRED`: Missing or whitespace-only `resolutionNotes` on `ASSIGNED → RESOLVED`, or missing/blank persisted `resolutionNotes` checked defensively on `RESOLVED → CLOSED`.
   - `422 TECHNICIAN_NOT_ELIGIBLE`: `assignedStaffId` does not reference an existing active user with role `TECHNICIAN`.
