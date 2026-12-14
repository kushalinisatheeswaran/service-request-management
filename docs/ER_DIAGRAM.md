# Entity-Relationship Diagram

Derived directly from `prisma/schema.prisma` and `prisma/migrations/20261212092924_init/migration.sql`.

Rendering status: not render-verified; preview in VS Code or on GitHub.

```mermaid
erDiagram
  User {
    string id PK "UUID"
    string name
    string email UK
    string passwordHash
    Role role "INTAKE | COORDINATOR | TECHNICIAN"
    boolean isActive "default true"
  }

  Customer {
    string id PK "UUID"
    string reference UK "CUST-000001 (customer_reference_seq)"
    string name
    string email
    string emailNormalized "indexed"
    string phone
    string phoneNormalized "indexed"
    CustomerStatus status "ACTIVE | INACTIVE"
    datetime createdAt "TIMESTAMPTZ(3)"
  }

  ServiceLocation {
    string id PK "UUID"
    string customerId FK "UNIQUE(id, customerId)"
    string label
    string address
  }

  Contact {
    string id PK "UUID"
    string locationId FK "belongs to ServiceLocation"
    string name
    string email "nullable"
    string emailNormalized "nullable, indexed"
    string phone "nullable"
    string phoneNormalized "nullable, indexed"
  }

  Request {
    string id PK "UUID"
    string reference UK "REQ-000001 (request_reference_seq)"
    string clientRequestId "UNIQUE(createdById, clientRequestId)"
    string createdById FK
    string customerId FK
    string locationId FK "composite FK (locationId, customerId)"
    string category
    string title
    string description
    RequestPriority priority "URGENT | NORMAL | LOW"
    RequestStatus status "NEW | TRIAGED | ASSIGNED | RESOLVED | CLOSED"
    string assignedStaffId FK "nullable"
    datetime createdAt "TIMESTAMPTZ(3)"
    datetime dueAt "TIMESTAMPTZ(3)"
    datetime triagedAt "nullable, TIMESTAMPTZ(3)"
    datetime assignedAt "nullable, TIMESTAMPTZ(3)"
    datetime resolvedAt "nullable, TIMESTAMPTZ(3)"
    datetime closedAt "nullable, TIMESTAMPTZ(3)"
    string resolutionNotes "nullable"
    int version "default 1"
  }

  RequestEvent {
    int id PK "SERIAL (RequestEvent_id_seq)"
    string requestId FK
    string actorId FK
    RequestEventType type "CREATED | EDITED | TRIAGED | ASSIGNED | REASSIGNED | PROGRESS_NOTE | RESOLVED | CLOSED"
    RequestStatus fromStatus "nullable"
    RequestStatus toStatus "nullable"
    json oldValue "nullable, JSONB"
    json newValue "nullable, JSONB"
    string note "nullable"
    datetime createdAt "TIMESTAMPTZ(3)"
  }

  AppSetting {
    string key PK "e.g. demo_clock"
    string value "JSON payload"
  }

  Customer ||--o{ ServiceLocation : "has locations (RESTRICT)"
  ServiceLocation ||--o{ Contact : "has contacts (CASCADE)"
  Customer ||--o{ Request : "receives requests (RESTRICT)"
  ServiceLocation ||--o{ Request : "serviced at via (locationId, customerId) (RESTRICT)"
  User ||--o{ Request : "creates (createdById, RESTRICT)"
  User |o--o{ Request : "assigned to optional (assignedStaffId, RESTRICT)"
  Request ||--o{ RequestEvent : "records audit events (RESTRICT)"
  User ||--o{ RequestEvent : "acts on events (RESTRICT)"
```

> **Note on Hierarchy:** Contacts belong to `ServiceLocation` (`Contact.locationId -> ServiceLocation.id`), not directly to `Customer`.

---

## SQL-Only Constraints & Sequences (Not Fully Representable in Mermaid)

All names and expressions below come verbatim from `prisma/migrations/20261212092924_init/migration.sql` and `scripts/db-reset.ts`:

1. **Composite Foreign Key (`Request_locationId_customerId_fkey`):**
   - Definition: `ALTER TABLE "Request" ADD CONSTRAINT "Request_locationId_customerId_fkey" FOREIGN KEY ("locationId", "customerId") REFERENCES "ServiceLocation"("id", "customerId") ON DELETE RESTRICT ON UPDATE CASCADE;`
   - Backed by unique index `"ServiceLocation_id_customerId_key"` on `"ServiceLocation"("id", "customerId")`.
   - Enforces at the database level that a service request can never reference a `ServiceLocation` belonging to a different `Customer` (tested in `DB01`).

2. **Creator-Scoped Idempotency Unique Index (`Request_createdById_clientRequestId_key`):**
   - Definition: `CREATE UNIQUE INDEX "Request_createdById_clientRequestId_key" ON "Request"("createdById", "clientRequestId");`
   - Guarantees at most one request row per creator (`User.id`) and `clientRequestId`, even under parallel submissions (tested in `DB04`, `RQ08`).

3. **SQL `CHECK` Constraints on `"Request"`:**
   - **`Request_dueAt_after_createdAt_check`:**
     `CHECK ("dueAt" > "createdAt")`
     Guarantees every SLA deadline is strictly later than its creation timestamp (tested in `DB03`).
   - **`Request_resolved_or_closed_requirements_check`:**
     `CHECK ("status" NOT IN ('RESOLVED', 'CLOSED') OR ("assignedStaffId" IS NOT NULL AND "resolutionNotes" IS NOT NULL AND length(regexp_replace("resolutionNotes", '[[:space:]]', '', 'g')) > 0))`
     Prevents `RESOLVED` or `CLOSED` rows from existing without an assigned technician and non-whitespace resolution notes, backing AC02 in PostgreSQL (tested in `DB02`).

4. **Customer Reference Sequence (`customer_reference_seq`):**
   - Definition: `CREATE SEQUENCE "customer_reference_seq" AS BIGINT START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;`
   - Queried atomically inside customer creation transactions (`nextval('customer_reference_seq')`) to format `CUST-000001` without `count + 1` race conditions (tested in `DB06`, `CU09`).

5. **Request Reference Sequence (`request_reference_seq`):**
   - Definition: `CREATE SEQUENCE "request_reference_seq" AS BIGINT START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;`
   - Queried atomically inside request creation transactions (`nextval('request_reference_seq')`) to format `REQ-000001` without consuming sequence numbers on idempotent replays (tested in `DB06`, `RQ06`, `RQ08`, `RQ10`).

6. **Request Event Sequence (`"RequestEvent_id_seq"`):**
   - `"RequestEvent"."id"` is defined as `SERIAL NOT NULL`, backed by PostgreSQL sequence `"RequestEvent_id_seq"`.
   - Provides a strictly monotonic integer primary key so timeline events (`ORDER BY id ASC`) stay deterministic even when two events share a millisecond timestamp (restarted cleanly by `scripts/db-reset.ts`).

7. **Additional SQL Indexes & Delete Integrity Rules:**
   - Unique single-column indexes: `"User_email_key"`, `"Customer_reference_key"`, `"Request_reference_key"`.
   - Non-unique duplicate-lookup and search indexes (allowing warn-only duplicate persistence): `"Customer_emailNormalized_idx"`, `"Customer_phoneNormalized_idx"`, `"Contact_emailNormalized_idx"`, `"Contact_phoneNormalized_idx"` (verified in `DB05`).
   - Query & sorting indexes: `"Request_status_dueAt_idx"`, `"Request_assignedStaffId_status_idx"`, `"Request_customerId_idx"`, `"ServiceLocation_customerId_idx"`, `"Contact_locationId_idx"`, `"RequestEvent_requestId_id_idx"`.
   - Referential integrity actions: `Contact -> ServiceLocation` uses `ON DELETE CASCADE`; all `User`, `Customer`, `ServiceLocation`, `Request`, and `RequestEvent` foreign keys use `ON DELETE RESTRICT` to protect audit history.
