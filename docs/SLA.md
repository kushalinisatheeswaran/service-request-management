# Service Level Agreement (SLA) Specification

## 1. Priority SLA Windows

All SLA deadlines are calculated in **UTC milliseconds** from `Request.createdAt` (`src/server/domain/sla.ts`):

| Priority | SLA Window (`SLA_HOURS`) | Calculation (`calculateDueAt`) |
| --- | --- | --- |
| `URGENT` | `4` hours | `createdAt + 4 * 3600 * 1000 ms` |
| `NORMAL` | `24` hours | `createdAt + 24 * 3600 * 1000 ms` |
| `LOW` | `72` hours | `createdAt + 72 * 3600 * 1000 ms` |

- `createdAt` is always provided by the injected `Clock` (never client-supplied and never a database `DEFAULT`).
- When `priority` changes during an intake edit (`PATCH /api/requests/[id]`), `dueAt` is recalculated from the **original `createdAt`**, preserving the rule that the SLA starts at creation.

---

## 2. SLA State Boundary Interpretation

> **At exactly the due instant it is due, after it is overdue.**

`getSlaState({ status, dueAt, resolvedAt }, now)` evaluates in the following order:

1. **`COMPLETED`**: `status` is `RESOLVED` or `CLOSED` (completed requests are never `OVERDUE`).
2. **`ON_TRACK`**: `now < dueAt` (strictly before the deadline).
3. **`DUE_NOW`**: `now == dueAt` (millisecond-level equality with `dueAt`; not overdue).
4. **`OVERDUE`**: `now > dueAt` (strictly greater than `dueAt`; `>=` is never used).

---

## 3. Late Resolution Flag (`resolvedLate`)

```ts
resolvedLate = resolvedAt != null && resolvedAt > dueAt
```

- Resolving at or before `dueAt` (`resolvedAt <= dueAt`) gives `resolvedLate = false`.
- Resolving strictly after `dueAt` (`resolvedAt > dueAt`) gives `resolvedLate = true`.
