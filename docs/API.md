# API Reference

All backend endpoints are mounted under the `/api` prefix. Errors use a consistent envelope:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable description.",
    "details": null
  }
}
```

---

## Authentication

### `POST /api/auth/login`
**Roles**: Public (Origin-checked)

**Request**
```json
{
  "email": "intake@api-doc-000d6a9a.test",
  "password": "DemoPassword123!"
}
```

**Success (`200 OK`, sets `HttpOnly; SameSite=Lax` cookie `srm_session=<jwt-token>`)**
```json
{
  "user": {
    "id": "b12b27b6-bd07-45f3-be79-7f2d1b3c517f",
    "name": "Nimali Perera",
    "email": "intake@api-doc-000d6a9a.test",
    "role": "INTAKE",
    "isActive": true
  }
}
```

**Error (`401 UNAUTHENTICATED`)**
```json
{
  "error": {
    "code": "UNAUTHENTICATED",
    "message": "Invalid email or password.",
    "details": null
  }
}
```

---

### `GET /api/auth/me`
**Roles**: Any active authenticated user

**Success (`200 OK`)**
```json
{
  "user": {
    "id": "b12b27b6-bd07-45f3-be79-7f2d1b3c517f",
    "name": "Nimali Perera",
    "email": "intake@api-doc-000d6a9a.test",
    "role": "INTAKE",
    "isActive": true
  }
}
```

**Error (`401 UNAUTHENTICATED`)**
```json
{
  "error": {
    "code": "UNAUTHENTICATED",
    "message": "Authentication required.",
    "details": null
  }
}
```

---

### `POST /api/auth/logout`
**Roles**: Public (Origin-checked, clears `srm_session` cookie)

**Success (`200 OK`)**
```json
{
  "ok": true
}
```

---

## Customers

Internal normalized columns (`emailNormalized`, `phoneNormalized`) are persisted for search and duplicate detection and are never returned in API responses.

### `GET /api/customers`
**Roles**: `INTAKE`, `COORDINATOR` (`TECHNICIAN` -> `403 FORBIDDEN`)

**Query Parameters**: `q`, `status` (`ACTIVE` | `INACTIVE`), `page` (default `1`), `pageSize` (default `20`, max `50`; values above `50` return `422 VALIDATION_ERROR`)

**Success (`200 OK`)** — `GET /api/customers?q=CUST-000067&page=1&pageSize=20`
```json
{
  "items": [
    {
      "id": "b965ed61-0597-420f-a712-5d349c4e1bf0",
      "reference": "CUST-000067",
      "name": "Lanka Cold Storage Ltd",
      "email": "ops.000d6a9a@lankacold.example",
      "phone": "077-123-4567",
      "status": "ACTIVE",
      "createdAt": "2026-12-12T11:20:15.165Z",
      "_count": {
        "locations": 1,
        "requests": 0
      }
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "totalPages": 1
}
```

**Error (`401 UNAUTHENTICATED`)**
```json
{
  "error": {
    "code": "UNAUTHENTICATED",
    "message": "Authentication required.",
    "details": null
  }
}
```

---

### `POST /api/customers`
**Roles**: `INTAKE` only (`COORDINATOR`, `TECHNICIAN` -> `403 FORBIDDEN`)

**Request**
```json
{
  "name": "Lanka Cold Storage Ltd",
  "email": "ops.000d6a9a@lankacold.example",
  "phone": "077-123-4567",
  "locations": [
    {
      "label": "Colombo Depot",
      "address": "42 Marine Drive, Colombo 03",
      "contacts": [
        {
          "name": "Kasun Silva",
          "email": "kasun.000d6a9a@lankacold.example",
          "phone": "+94 71 555 0101"
        }
      ]
    }
  ]
}
```

**Success (`201 Created`)**
```json
{
  "customer": {
    "id": "b965ed61-0597-420f-a712-5d349c4e1bf0",
    "reference": "CUST-000067",
    "name": "Lanka Cold Storage Ltd",
    "email": "ops.000d6a9a@lankacold.example",
    "phone": "077-123-4567",
    "status": "ACTIVE",
    "createdAt": "2026-12-12T11:20:15.165Z",
    "locations": [
      {
        "id": "33f774ef-6b40-4f22-818d-c5cff06bd9ce",
        "customerId": "b965ed61-0597-420f-a712-5d349c4e1bf0",
        "label": "Colombo Depot",
        "address": "42 Marine Drive, Colombo 03",
        "contacts": [
          {
            "id": "64716272-4314-4ee0-9e8a-e382a3cc5bfe",
            "locationId": "33f774ef-6b40-4f22-818d-c5cff06bd9ce",
            "name": "Kasun Silva",
            "email": "kasun.000d6a9a@lankacold.example",
            "phone": "+94 71 555 0101"
          }
        ]
      }
    ]
  }
}
```

**Error (`409 DUPLICATE_WARNING`)** — resubmit with `"allowDuplicate": true` to proceed
```json
{
  "error": {
    "code": "DUPLICATE_WARNING",
    "message": "Potential duplicate customer or contact detected. Resubmit with allowDuplicate: true to proceed.",
    "details": {
      "matches": [
        {
          "customerId": "b965ed61-0597-420f-a712-5d349c4e1bf0",
          "customerReference": "CUST-000067",
          "customerName": "Lanka Cold Storage Ltd",
          "matchedField": "email",
          "source": "customer"
        }
      ]
    }
  }
}
```

---

### `GET /api/customers/[id]`
**Roles**: `INTAKE`, `COORDINATOR`

**Success (`200 OK`)**
```json
{
  "customer": {
    "id": "b965ed61-0597-420f-a712-5d349c4e1bf0",
    "reference": "CUST-000067",
    "name": "Lanka Cold Storage Ltd",
    "email": "ops.000d6a9a@lankacold.example",
    "phone": "077-123-4567",
    "status": "ACTIVE",
    "createdAt": "2026-12-12T11:20:15.165Z",
    "locations": [
      {
        "id": "33f774ef-6b40-4f22-818d-c5cff06bd9ce",
        "customerId": "b965ed61-0597-420f-a712-5d349c4e1bf0",
        "label": "Colombo Depot",
        "address": "42 Marine Drive, Colombo 03",
        "contacts": [
          {
            "id": "64716272-4314-4ee0-9e8a-e382a3cc5bfe",
            "locationId": "33f774ef-6b40-4f22-818d-c5cff06bd9ce",
            "name": "Kasun Silva",
            "email": "kasun.000d6a9a@lankacold.example",
            "phone": "+94 71 555 0101"
          }
        ]
      }
    ],
    "_count": {
      "requests": 0
    }
  }
}
```

**Error (`404 NOT_FOUND`)**
```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Customer not found.",
    "details": null
  }
}
```

---

### `PATCH /api/customers/[id]`
**Roles**: `INTAKE` only

**Request**
```json
{
  "status": "INACTIVE"
}
```

**Success (`200 OK`)**
```json
{
  "customer": {
    "id": "b965ed61-0597-420f-a712-5d349c4e1bf0",
    "reference": "CUST-000067",
    "name": "Lanka Cold Storage Ltd",
    "email": "ops.000d6a9a@lankacold.example",
    "phone": "077-123-4567",
    "status": "INACTIVE",
    "createdAt": "2026-12-12T11:20:15.165Z",
    "locations": [
      {
        "id": "33f774ef-6b40-4f22-818d-c5cff06bd9ce",
        "customerId": "b965ed61-0597-420f-a712-5d349c4e1bf0",
        "label": "Colombo Depot",
        "address": "42 Marine Drive, Colombo 03",
        "contacts": [
          {
            "id": "64716272-4314-4ee0-9e8a-e382a3cc5bfe",
            "locationId": "33f774ef-6b40-4f22-818d-c5cff06bd9ce",
            "name": "Kasun Silva",
            "email": "kasun.000d6a9a@lankacold.example",
            "phone": "+94 71 555 0101"
          }
        ]
      }
    ]
  }
}
```

**Error (`422 VALIDATION_ERROR`)** — e.g. `{ "phone": "123" }`
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed.",
    "details": {
      "issues": [
        {
          "path": "phone",
          "message": "Invalid phone number.",
          "code": "invalid_format"
        }
      ]
    }
  }
}
```

---

### `DELETE /api/customers/[id]`
**Roles**: `INTAKE` receives `409`; `COORDINATOR` and `TECHNICIAN` receive `403 FORBIDDEN`. Customers are never deleted.

**Response when no requests exist (`409 CUSTOMER_DELETION_NOT_SUPPORTED`)**
```json
{
  "error": {
    "code": "CUSTOMER_DELETION_NOT_SUPPORTED",
    "message": "Customer deletion is not supported; use PATCH /api/customers/[id] to change status to INACTIVE.",
    "details": null
  }
}
```

**Response when service requests exist (`409 CUSTOMER_HAS_HISTORY`)**
```json
{
  "error": {
    "code": "CUSTOMER_HAS_HISTORY",
    "message": "Customer has service request history and cannot be deleted.",
    "details": {
      "requestCount": 1
    }
  }
}
```

---

## Locations & Contacts

### `GET /api/customers/[id]/locations`
**Roles**: `INTAKE`, `COORDINATOR`

**Success (`200 OK`)**
```json
{
  "items": [
    {
      "id": "33f774ef-6b40-4f22-818d-c5cff06bd9ce",
      "customerId": "b965ed61-0597-420f-a712-5d349c4e1bf0",
      "label": "Colombo Depot",
      "address": "42 Marine Drive, Colombo 03",
      "contacts": [
        {
          "id": "64716272-4314-4ee0-9e8a-e382a3cc5bfe",
          "locationId": "33f774ef-6b40-4f22-818d-c5cff06bd9ce",
          "name": "Kasun Silva",
          "email": "kasun.000d6a9a@lankacold.example",
          "phone": "+94 71 555 0101"
        }
      ]
    },
    {
      "id": "34db3a6e-1f45-44f8-b4bb-a04357e48d70",
      "customerId": "b965ed61-0597-420f-a712-5d349c4e1bf0",
      "label": "Galle Warehouse",
      "address": "88 Harbor Rd, Galle",
      "contacts": [
        {
          "id": "6060c7ba-1da6-4793-8021-3106a55396b6",
          "locationId": "34db3a6e-1f45-44f8-b4bb-a04357e48d70",
          "name": "Ruwan Fernando",
          "email": null,
          "phone": "077-333-4455"
        }
      ]
    }
  ]
}
```

**Error (`404 NOT_FOUND`)**
```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Customer not found.",
    "details": null
  }
}
```

---

### `POST /api/customers/[id]/locations`
**Roles**: `INTAKE` only

**Request**
```json
{
  "label": "Galle Warehouse",
  "address": "88 Harbor Rd, Galle",
  "contacts": [
    {
      "name": "Ruwan Fernando",
      "phone": "077-333-4455"
    }
  ]
}
```

**Success (`201 Created`)**
```json
{
  "location": {
    "id": "34db3a6e-1f45-44f8-b4bb-a04357e48d70",
    "customerId": "b965ed61-0597-420f-a712-5d349c4e1bf0",
    "label": "Galle Warehouse",
    "address": "88 Harbor Rd, Galle",
    "contacts": [
      {
        "id": "6060c7ba-1da6-4793-8021-3106a55396b6",
        "locationId": "34db3a6e-1f45-44f8-b4bb-a04357e48d70",
        "name": "Ruwan Fernando",
        "email": null,
        "phone": "077-333-4455"
      }
    ]
  }
}
```

**Error (`422 CUSTOMER_INACTIVE`)**
```json
{
  "error": {
    "code": "CUSTOMER_INACTIVE",
    "message": "Operation is not allowed because the customer is inactive.",
    "details": null
  }
}
```

---

### `POST /api/customers/[id]/locations/[locationId]/contacts`
**Roles**: `INTAKE` only

**Request**
```json
{
  "name": "Dilani Jayawardena",
  "email": "dilani.000d6a9a@lankacold.example"
}
```

**Success (`201 Created`)**
```json
{
  "contact": {
    "id": "4d7f55ac-6caf-441f-8c62-c2aef78b1dc9",
    "locationId": "33f774ef-6b40-4f22-818d-c5cff06bd9ce",
    "name": "Dilani Jayawardena",
    "email": "dilani.000d6a9a@lankacold.example",
    "phone": null
  }
}
```

**Error (`422 VALIDATION_ERROR`)** — e.g. missing both `email` and `phone`
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed.",
    "details": {
      "issues": [
        {
          "path": "email",
          "message": "At least one of email or phone is required for a contact.",
          "code": "custom"
        }
      ]
    }
  }
}
```

---

## Service Requests

All request endpoints validate inputs strictly and return whitelist DTOs without internal columns (`createdById`, `customerId`, `locationId`, `assignedStaffId`, `actorId`, `requestId`).

### `POST /api/requests`
**Roles**: `INTAKE` only (`COORDINATOR`, `TECHNICIAN` -> `403 FORBIDDEN`)

**Categories**: `PLUMBING`, `ELECTRICAL`, `HVAC`, `NETWORK`, `INSTALLATION`, `GENERAL`
**Priorities**: `URGENT` (4h), `NORMAL` (24h), `LOW` (72h)

**Request**
```json
{
  "clientRequestId": "req-doc-d740a6bb",
  "customerId": "c9a417f0-dfd2-4fa0-84db-8a3f01c4448f",
  "locationId": "03f906fe-6206-4d80-a737-5350f7477408",
  "category": "HVAC",
  "title": "Chiller unit temperature spike",
  "description": "Cold room B exceeding -12C threshold.",
  "priority": "NORMAL"
}
```

**Success (`201 Created`)**
```json
{
  "request": {
    "id": "d1fc6d26-d913-4b68-add2-7ecfe03776b0",
    "reference": "REQ-000071",
    "clientRequestId": "req-doc-d740a6bb",
    "category": "HVAC",
    "title": "Chiller unit temperature spike",
    "description": "Cold room B exceeding -12C threshold.",
    "priority": "NORMAL",
    "status": "NEW",
    "version": 1,
    "createdAt": "2026-12-12T15:20:39.020Z",
    "dueAt": "2026-12-13T15:20:39.020Z",
    "triagedAt": null,
    "assignedAt": null,
    "resolvedAt": null,
    "closedAt": null,
    "resolutionNotes": null,
    "slaState": "ON_TRACK",
    "resolvedLate": false,
    "customer": {
      "id": "c9a417f0-dfd2-4fa0-84db-8a3f01c4448f",
      "reference": "CUST-000393",
      "name": "Lanka Cold Storage Ltd"
    },
    "location": {
      "id": "03f906fe-6206-4d80-a737-5350f7477408",
      "label": "Colombo Cold Room",
      "address": "42 Marine Drive, Colombo 03"
    },
    "assignedStaff": null,
    "events": [
      {
        "id": 32,
        "type": "CREATED",
        "fromStatus": null,
        "toStatus": "NEW",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T15:20:39.020Z",
        "actor": {
          "id": "39cfde17-eecc-4185-84eb-1bc40a0e455d",
          "name": "Nimali Perera"
        }
      }
    ]
  }
}
```

**Idempotent Replay (`200 OK`, Header `Idempotent-Replayed: true`)** — same `clientRequestId` and same payload by the same creator
```json
{
  "request": {
    "id": "d1fc6d26-d913-4b68-add2-7ecfe03776b0",
    "reference": "REQ-000071",
    "clientRequestId": "req-doc-d740a6bb",
    "category": "HVAC",
    "title": "Chiller unit temperature spike",
    "description": "Cold room B exceeding -12C threshold.",
    "priority": "NORMAL",
    "status": "NEW",
    "version": 1,
    "createdAt": "2026-12-12T15:20:39.020Z",
    "dueAt": "2026-12-13T15:20:39.020Z",
    "triagedAt": null,
    "assignedAt": null,
    "resolvedAt": null,
    "closedAt": null,
    "resolutionNotes": null,
    "slaState": "ON_TRACK",
    "resolvedLate": false,
    "customer": {
      "id": "c9a417f0-dfd2-4fa0-84db-8a3f01c4448f",
      "reference": "CUST-000393",
      "name": "Lanka Cold Storage Ltd"
    },
    "location": {
      "id": "03f906fe-6206-4d80-a737-5350f7477408",
      "label": "Colombo Cold Room",
      "address": "42 Marine Drive, Colombo 03"
    },
    "assignedStaff": null,
    "events": [
      {
        "id": 32,
        "type": "CREATED",
        "fromStatus": null,
        "toStatus": "NEW",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T15:20:39.020Z",
        "actor": {
          "id": "39cfde17-eecc-4185-84eb-1bc40a0e455d",
          "name": "Nimali Perera"
        }
      }
    ]
  }
}
```

**Error (`422 IDEMPOTENCY_KEY_REUSED`)** — same `clientRequestId` with a different payload
```json
{
  "error": {
    "code": "IDEMPOTENCY_KEY_REUSED",
    "message": "clientRequestId has already been used with a different request payload.",
    "details": null
  }
}
```

**Error (`422 LOCATION_CUSTOMER_MISMATCH`)** — `locationId` belongs to another customer
```json
{
  "error": {
    "code": "LOCATION_CUSTOMER_MISMATCH",
    "message": "Service location does not belong to the specified customer.",
    "details": null
  }
}
```

---

### `GET /api/requests/[id]`
**Roles**: `INTAKE`, `COORDINATOR`, and `TECHNICIAN` (when `assignedStaffId === user.id`; unassigned or assigned to another technician returns `404 NOT_FOUND`)

When `EDITED` audit events on the request reference `locationId` values, the response optionally includes `locationLabels` (`Record<string, string>`) resolving only those location IDs belonging to that request's customer so timelines can show readable location names without extra API calls or exposing other customer locations to technicians.

**Derived from code, not captured (`locationLabels` additive snippet on historical location edit):**
```json
{
  "request": {
    "locationLabels": {
      "03f906fe-6206-4d80-a737-5350f7477408": "Colombo Cold Room",
      "7c8b6f20-4119-4f7c-b3a4-8b102f9d1111": "Biyagama Plant"
    }
  }
}
```

**Success (`200 OK`)**
```json
{
  "request": {
    "id": "d1fc6d26-d913-4b68-add2-7ecfe03776b0",
    "reference": "REQ-000071",
    "clientRequestId": "req-doc-d740a6bb",
    "category": "HVAC",
    "title": "Chiller unit temperature spike",
    "description": "Cold room B exceeding -12C threshold.",
    "priority": "URGENT",
    "status": "NEW",
    "version": 2,
    "createdAt": "2026-12-12T15:20:39.020Z",
    "dueAt": "2026-12-12T19:20:39.020Z",
    "triagedAt": null,
    "assignedAt": null,
    "resolvedAt": null,
    "closedAt": null,
    "resolutionNotes": null,
    "slaState": "ON_TRACK",
    "resolvedLate": false,
    "customer": {
      "id": "c9a417f0-dfd2-4fa0-84db-8a3f01c4448f",
      "reference": "CUST-000393",
      "name": "Lanka Cold Storage Ltd"
    },
    "location": {
      "id": "03f906fe-6206-4d80-a737-5350f7477408",
      "label": "Colombo Cold Room",
      "address": "42 Marine Drive, Colombo 03"
    },
    "assignedStaff": null,
    "events": [
      {
        "id": 32,
        "type": "CREATED",
        "fromStatus": null,
        "toStatus": "NEW",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T15:20:39.020Z",
        "actor": {
          "id": "39cfde17-eecc-4185-84eb-1bc40a0e455d",
          "name": "Nimali Perera"
        }
      },
      {
        "id": 33,
        "type": "EDITED",
        "fromStatus": null,
        "toStatus": null,
        "oldValue": {
          "dueAt": "2026-12-13T15:20:39.020Z",
          "priority": "NORMAL"
        },
        "newValue": {
          "dueAt": "2026-12-12T19:20:39.020Z",
          "priority": "URGENT"
        },
        "note": null,
        "createdAt": "2026-12-12T15:20:40.987Z",
        "actor": {
          "id": "39cfde17-eecc-4185-84eb-1bc40a0e455d",
          "name": "Nimali Perera"
        }
      }
    ]
  }
}
```

**Error (`404 NOT_FOUND`)** — missing request ID or request not assigned to the calling technician
```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Service request not found.",
    "details": null
  }
}
```

---

### `PATCH /api/requests/[id]`
**Roles**: `INTAKE` only (allowed only when `status` is `NEW` or `TRIAGED`; `409 REQUEST_NOT_EDITABLE` otherwise)

**Request** — priority change recalculates `dueAt` from original `createdAt`
```json
{
  "priority": "URGENT",
  "expectedVersion": 1
}
```

**Success (`200 OK`)**
```json
{
  "request": {
    "id": "d1fc6d26-d913-4b68-add2-7ecfe03776b0",
    "reference": "REQ-000071",
    "clientRequestId": "req-doc-d740a6bb",
    "category": "HVAC",
    "title": "Chiller unit temperature spike",
    "description": "Cold room B exceeding -12C threshold.",
    "priority": "URGENT",
    "status": "NEW",
    "version": 2,
    "createdAt": "2026-12-12T15:20:39.020Z",
    "dueAt": "2026-12-12T19:20:39.020Z",
    "triagedAt": null,
    "assignedAt": null,
    "resolvedAt": null,
    "closedAt": null,
    "resolutionNotes": null,
    "slaState": "ON_TRACK",
    "resolvedLate": false,
    "customer": {
      "id": "c9a417f0-dfd2-4fa0-84db-8a3f01c4448f",
      "reference": "CUST-000393",
      "name": "Lanka Cold Storage Ltd"
    },
    "location": {
      "id": "03f906fe-6206-4d80-a737-5350f7477408",
      "label": "Colombo Cold Room",
      "address": "42 Marine Drive, Colombo 03"
    },
    "assignedStaff": null,
    "events": [
      {
        "id": 32,
        "type": "CREATED",
        "fromStatus": null,
        "toStatus": "NEW",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T15:20:39.020Z",
        "actor": {
          "id": "39cfde17-eecc-4185-84eb-1bc40a0e455d",
          "name": "Nimali Perera"
        }
      },
      {
        "id": 33,
        "type": "EDITED",
        "fromStatus": null,
        "toStatus": null,
        "oldValue": {
          "dueAt": "2026-12-13T15:20:39.020Z",
          "priority": "NORMAL"
        },
        "newValue": {
          "dueAt": "2026-12-12T19:20:39.020Z",
          "priority": "URGENT"
        },
        "note": null,
        "createdAt": "2026-12-12T15:20:40.987Z",
        "actor": {
          "id": "39cfde17-eecc-4185-84eb-1bc40a0e455d",
          "name": "Nimali Perera"
        }
      }
    ]
  }
}
```

**Error (`409 VERSION_CONFLICT`)** — stale `expectedVersion`
```json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "Service request version does not match expectedVersion.",
    "details": null
  }
}
```

### `PATCH /api/requests/[id]/status`
Roles: `INTAKE`, `COORDINATOR`, `TECHNICIAN` (strictly sequential transitions enforced in `src/server/domain/lifecycle.ts`: `NEW -> TRIAGED -> ASSIGNED (reassignment -> ASSIGNED) -> RESOLVED -> CLOSED`; non-assignee `TECHNICIAN` receives `404 NOT_FOUND`).

Body (`application/json`, `.strict()`): `{ "status": "TRIAGED" | "ASSIGNED" | "RESOLVED" | "CLOSED" | "NEW", "assignedStaffId"?: string, "resolutionNotes"?: string, "expectedVersion"?: number >= 1 }`.

**Request** — `NEW -> TRIAGED` (`INTAKE`)
```json
{
  "status": "TRIAGED",
  "expectedVersion": 1
}
```

**Response (`200 OK`)** — `NEW -> TRIAGED` by `INTAKE`
```json
{
  "request": {
    "id": "de8d4938-facf-4ac2-9a2d-b888709f4054",
    "reference": "REQ-000217",
    "clientRequestId": "cap-125861e7-01",
    "category": "ELECTRICAL",
    "title": "Main breaker trips under load",
    "description": "Feeder breaker trips at peak HVAC demand.",
    "priority": "URGENT",
    "status": "TRIAGED",
    "version": 2,
    "createdAt": "2026-12-12T16:09:37.023Z",
    "dueAt": "2026-12-12T20:09:37.023Z",
    "triagedAt": "2026-12-12T16:09:37.701Z",
    "assignedAt": null,
    "resolvedAt": null,
    "closedAt": null,
    "resolutionNotes": null,
    "slaState": "ON_TRACK",
    "resolvedLate": false,
    "customer": {
      "id": "b447e3df-0b65-4ea7-b4f0-baab7204c5c8",
      "reference": "CUST-000587",
      "name": "Capture Customer 125861e7"
    },
    "location": {
      "id": "b98f4c56-1712-4225-9e0f-1990afe8e030",
      "label": "Main Substation",
      "address": "100 Galle Rd, Colombo"
    },
    "assignedStaff": null,
    "events": [
      {
        "id": 228,
        "type": "CREATED",
        "fromStatus": null,
        "toStatus": "NEW",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.023Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 229,
        "type": "TRIAGED",
        "fromStatus": "NEW",
        "toStatus": "TRIAGED",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.701Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      }
    ]
  }
}
```

**Request** — `TRIAGED -> ASSIGNED` (`COORDINATOR`)
```json
{
  "status": "ASSIGNED",
  "assignedStaffId": "4ba32ec4-c536-462b-9015-f06b98578d98",
  "expectedVersion": 2
}
```

**Response (`200 OK`)** — `TRIAGED -> ASSIGNED` by `COORDINATOR`
```json
{
  "request": {
    "id": "de8d4938-facf-4ac2-9a2d-b888709f4054",
    "reference": "REQ-000217",
    "clientRequestId": "cap-125861e7-01",
    "category": "ELECTRICAL",
    "title": "Main breaker trips under load",
    "description": "Feeder breaker trips at peak HVAC demand.",
    "priority": "URGENT",
    "status": "ASSIGNED",
    "version": 3,
    "createdAt": "2026-12-12T16:09:37.023Z",
    "dueAt": "2026-12-12T20:09:37.023Z",
    "triagedAt": "2026-12-12T16:09:37.701Z",
    "assignedAt": "2026-12-12T16:09:38.465Z",
    "resolvedAt": null,
    "closedAt": null,
    "resolutionNotes": null,
    "slaState": "ON_TRACK",
    "resolvedLate": false,
    "customer": {
      "id": "b447e3df-0b65-4ea7-b4f0-baab7204c5c8",
      "reference": "CUST-000587",
      "name": "Capture Customer 125861e7"
    },
    "location": {
      "id": "b98f4c56-1712-4225-9e0f-1990afe8e030",
      "label": "Main Substation",
      "address": "100 Galle Rd, Colombo"
    },
    "assignedStaff": {
      "id": "4ba32ec4-c536-462b-9015-f06b98578d98",
      "name": "Kasun Technician"
    },
    "events": [
      {
        "id": 228,
        "type": "CREATED",
        "fromStatus": null,
        "toStatus": "NEW",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.023Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 229,
        "type": "TRIAGED",
        "fromStatus": "NEW",
        "toStatus": "TRIAGED",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.701Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 230,
        "type": "ASSIGNED",
        "fromStatus": "TRIAGED",
        "toStatus": "ASSIGNED",
        "oldValue": {
          "assignedStaffId": null
        },
        "newValue": {
          "assignedStaffId": "4ba32ec4-c536-462b-9015-f06b98578d98",
          "assignedStaffName": "Kasun Technician"
        },
        "note": null,
        "createdAt": "2026-12-12T16:09:38.465Z",
        "actor": {
          "id": "9e42e04b-5e4a-492d-8338-89ac6deda90a",
          "name": "Suresh Coordinator"
        }
      }
    ]
  }
}
```

**Request** — `ASSIGNED -> ASSIGNED` (`REASSIGNED`, `COORDINATOR`)
```json
{
  "status": "ASSIGNED",
  "assignedStaffId": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
  "expectedVersion": 3
}
```

**Response (`200 OK`)** — `ASSIGNED -> ASSIGNED` (`REASSIGNED`) by `COORDINATOR`
```json
{
  "request": {
    "id": "de8d4938-facf-4ac2-9a2d-b888709f4054",
    "reference": "REQ-000217",
    "clientRequestId": "cap-125861e7-01",
    "category": "ELECTRICAL",
    "title": "Main breaker trips under load",
    "description": "Feeder breaker trips at peak HVAC demand.",
    "priority": "URGENT",
    "status": "ASSIGNED",
    "version": 4,
    "createdAt": "2026-12-12T16:09:37.023Z",
    "dueAt": "2026-12-12T20:09:37.023Z",
    "triagedAt": "2026-12-12T16:09:37.701Z",
    "assignedAt": "2026-12-12T16:09:39.253Z",
    "resolvedAt": null,
    "closedAt": null,
    "resolutionNotes": null,
    "slaState": "ON_TRACK",
    "resolvedLate": false,
    "customer": {
      "id": "b447e3df-0b65-4ea7-b4f0-baab7204c5c8",
      "reference": "CUST-000587",
      "name": "Capture Customer 125861e7"
    },
    "location": {
      "id": "b98f4c56-1712-4225-9e0f-1990afe8e030",
      "label": "Main Substation",
      "address": "100 Galle Rd, Colombo"
    },
    "assignedStaff": {
      "id": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
      "name": "Amal Technician"
    },
    "events": [
      {
        "id": 228,
        "type": "CREATED",
        "fromStatus": null,
        "toStatus": "NEW",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.023Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 229,
        "type": "TRIAGED",
        "fromStatus": "NEW",
        "toStatus": "TRIAGED",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.701Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 230,
        "type": "ASSIGNED",
        "fromStatus": "TRIAGED",
        "toStatus": "ASSIGNED",
        "oldValue": {
          "assignedStaffId": null
        },
        "newValue": {
          "assignedStaffId": "4ba32ec4-c536-462b-9015-f06b98578d98",
          "assignedStaffName": "Kasun Technician"
        },
        "note": null,
        "createdAt": "2026-12-12T16:09:38.465Z",
        "actor": {
          "id": "9e42e04b-5e4a-492d-8338-89ac6deda90a",
          "name": "Suresh Coordinator"
        }
      },
      {
        "id": 231,
        "type": "REASSIGNED",
        "fromStatus": "ASSIGNED",
        "toStatus": "ASSIGNED",
        "oldValue": {
          "assignedStaffId": "4ba32ec4-c536-462b-9015-f06b98578d98",
          "assignedStaffName": "Kasun Technician"
        },
        "newValue": {
          "assignedStaffId": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
          "assignedStaffName": "Amal Technician"
        },
        "note": null,
        "createdAt": "2026-12-12T16:09:39.253Z",
        "actor": {
          "id": "9e42e04b-5e4a-492d-8338-89ac6deda90a",
          "name": "Suresh Coordinator"
        }
      }
    ]
  }
}
```

**Request** — `ASSIGNED -> RESOLVED` (assigned `TECHNICIAN`)
```json
{
  "status": "RESOLVED",
  "resolutionNotes": "Replaced burnt terminal lug and load-tested for 20 minutes.",
  "expectedVersion": 5
}
```

**Response (`200 OK`)** — `ASSIGNED -> RESOLVED` by assigned `TECHNICIAN`
```json
{
  "request": {
    "id": "de8d4938-facf-4ac2-9a2d-b888709f4054",
    "reference": "REQ-000217",
    "clientRequestId": "cap-125861e7-01",
    "category": "ELECTRICAL",
    "title": "Main breaker trips under load",
    "description": "Feeder breaker trips at peak HVAC demand.",
    "priority": "URGENT",
    "status": "RESOLVED",
    "version": 6,
    "createdAt": "2026-12-12T16:09:37.023Z",
    "dueAt": "2026-12-12T20:09:37.023Z",
    "triagedAt": "2026-12-12T16:09:37.701Z",
    "assignedAt": "2026-12-12T16:09:39.253Z",
    "resolvedAt": "2026-12-12T16:09:41.340Z",
    "closedAt": null,
    "resolutionNotes": "Replaced burnt terminal lug and load-tested for 20 minutes.",
    "slaState": "COMPLETED",
    "resolvedLate": false,
    "customer": {
      "id": "b447e3df-0b65-4ea7-b4f0-baab7204c5c8",
      "reference": "CUST-000587",
      "name": "Capture Customer 125861e7"
    },
    "location": {
      "id": "b98f4c56-1712-4225-9e0f-1990afe8e030",
      "label": "Main Substation",
      "address": "100 Galle Rd, Colombo"
    },
    "assignedStaff": {
      "id": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
      "name": "Amal Technician"
    },
    "events": [
      {
        "id": 228,
        "type": "CREATED",
        "fromStatus": null,
        "toStatus": "NEW",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.023Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 229,
        "type": "TRIAGED",
        "fromStatus": "NEW",
        "toStatus": "TRIAGED",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.701Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 230,
        "type": "ASSIGNED",
        "fromStatus": "TRIAGED",
        "toStatus": "ASSIGNED",
        "oldValue": {
          "assignedStaffId": null
        },
        "newValue": {
          "assignedStaffId": "4ba32ec4-c536-462b-9015-f06b98578d98",
          "assignedStaffName": "Kasun Technician"
        },
        "note": null,
        "createdAt": "2026-12-12T16:09:38.465Z",
        "actor": {
          "id": "9e42e04b-5e4a-492d-8338-89ac6deda90a",
          "name": "Suresh Coordinator"
        }
      },
      {
        "id": 231,
        "type": "REASSIGNED",
        "fromStatus": "ASSIGNED",
        "toStatus": "ASSIGNED",
        "oldValue": {
          "assignedStaffId": "4ba32ec4-c536-462b-9015-f06b98578d98",
          "assignedStaffName": "Kasun Technician"
        },
        "newValue": {
          "assignedStaffId": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
          "assignedStaffName": "Amal Technician"
        },
        "note": null,
        "createdAt": "2026-12-12T16:09:39.253Z",
        "actor": {
          "id": "9e42e04b-5e4a-492d-8338-89ac6deda90a",
          "name": "Suresh Coordinator"
        }
      },
      {
        "id": 232,
        "type": "PROGRESS_NOTE",
        "fromStatus": "ASSIGNED",
        "toStatus": "ASSIGNED",
        "oldValue": null,
        "newValue": null,
        "note": "Isolated feeder B; awaiting replacement lug.",
        "createdAt": "2026-12-12T16:09:40.246Z",
        "actor": {
          "id": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
          "name": "Amal Technician"
        }
      },
      {
        "id": 233,
        "type": "RESOLVED",
        "fromStatus": "ASSIGNED",
        "toStatus": "RESOLVED",
        "oldValue": null,
        "newValue": null,
        "note": "Replaced burnt terminal lug and load-tested for 20 minutes.",
        "createdAt": "2026-12-12T16:09:41.340Z",
        "actor": {
          "id": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
          "name": "Amal Technician"
        }
      }
    ]
  }
}
```

**Request** — `RESOLVED -> CLOSED` (`COORDINATOR`)
```json
{
  "status": "CLOSED",
  "expectedVersion": 6
}
```

**Response (`200 OK`)** — `RESOLVED -> CLOSED` by `COORDINATOR`
```json
{
  "request": {
    "id": "de8d4938-facf-4ac2-9a2d-b888709f4054",
    "reference": "REQ-000217",
    "clientRequestId": "cap-125861e7-01",
    "category": "ELECTRICAL",
    "title": "Main breaker trips under load",
    "description": "Feeder breaker trips at peak HVAC demand.",
    "priority": "URGENT",
    "status": "CLOSED",
    "version": 7,
    "createdAt": "2026-12-12T16:09:37.023Z",
    "dueAt": "2026-12-12T20:09:37.023Z",
    "triagedAt": "2026-12-12T16:09:37.701Z",
    "assignedAt": "2026-12-12T16:09:39.253Z",
    "resolvedAt": "2026-12-12T16:09:41.340Z",
    "closedAt": "2026-12-12T16:09:42.505Z",
    "resolutionNotes": "Replaced burnt terminal lug and load-tested for 20 minutes.",
    "slaState": "COMPLETED",
    "resolvedLate": false,
    "customer": {
      "id": "b447e3df-0b65-4ea7-b4f0-baab7204c5c8",
      "reference": "CUST-000587",
      "name": "Capture Customer 125861e7"
    },
    "location": {
      "id": "b98f4c56-1712-4225-9e0f-1990afe8e030",
      "label": "Main Substation",
      "address": "100 Galle Rd, Colombo"
    },
    "assignedStaff": {
      "id": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
      "name": "Amal Technician"
    },
    "events": [
      {
        "id": 228,
        "type": "CREATED",
        "fromStatus": null,
        "toStatus": "NEW",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.023Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 229,
        "type": "TRIAGED",
        "fromStatus": "NEW",
        "toStatus": "TRIAGED",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.701Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 230,
        "type": "ASSIGNED",
        "fromStatus": "TRIAGED",
        "toStatus": "ASSIGNED",
        "oldValue": {
          "assignedStaffId": null
        },
        "newValue": {
          "assignedStaffId": "4ba32ec4-c536-462b-9015-f06b98578d98",
          "assignedStaffName": "Kasun Technician"
        },
        "note": null,
        "createdAt": "2026-12-12T16:09:38.465Z",
        "actor": {
          "id": "9e42e04b-5e4a-492d-8338-89ac6deda90a",
          "name": "Suresh Coordinator"
        }
      },
      {
        "id": 231,
        "type": "REASSIGNED",
        "fromStatus": "ASSIGNED",
        "toStatus": "ASSIGNED",
        "oldValue": {
          "assignedStaffId": "4ba32ec4-c536-462b-9015-f06b98578d98",
          "assignedStaffName": "Kasun Technician"
        },
        "newValue": {
          "assignedStaffId": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
          "assignedStaffName": "Amal Technician"
        },
        "note": null,
        "createdAt": "2026-12-12T16:09:39.253Z",
        "actor": {
          "id": "9e42e04b-5e4a-492d-8338-89ac6deda90a",
          "name": "Suresh Coordinator"
        }
      },
      {
        "id": 232,
        "type": "PROGRESS_NOTE",
        "fromStatus": "ASSIGNED",
        "toStatus": "ASSIGNED",
        "oldValue": null,
        "newValue": null,
        "note": "Isolated feeder B; awaiting replacement lug.",
        "createdAt": "2026-12-12T16:09:40.246Z",
        "actor": {
          "id": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
          "name": "Amal Technician"
        }
      },
      {
        "id": 233,
        "type": "RESOLVED",
        "fromStatus": "ASSIGNED",
        "toStatus": "RESOLVED",
        "oldValue": null,
        "newValue": null,
        "note": "Replaced burnt terminal lug and load-tested for 20 minutes.",
        "createdAt": "2026-12-12T16:09:41.340Z",
        "actor": {
          "id": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
          "name": "Amal Technician"
        }
      },
      {
        "id": 234,
        "type": "CLOSED",
        "fromStatus": "RESOLVED",
        "toStatus": "CLOSED",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:42.505Z",
        "actor": {
          "id": "9e42e04b-5e4a-492d-8338-89ac6deda90a",
          "name": "Suresh Coordinator"
        }
      }
    ]
  }
}
```

**Error (`409 INVALID_TRANSITION`)** — invalid transition (e.g., `NEW -> ASSIGNED`, `CLOSED -> CLOSED`, or closing an unresolved request)
```json
{
  "error": {
    "code": "INVALID_TRANSITION",
    "message": "Cannot transition request from CLOSED to CLOSED.",
    "details": null
  }
}
```

**Error (`422 RESOLUTION_NOTES_REQUIRED`)** — missing or blank `resolutionNotes` when resolving
```json
{
  "error": {
    "code": "RESOLUTION_NOTES_REQUIRED",
    "message": "Non-blank resolutionNotes are required to resolve a request.",
    "details": null
  }
}
```

**Error (`422 TECHNICIAN_NOT_ELIGIBLE`)** — assignee is inactive, missing, or not a `TECHNICIAN`
```json
{
  "error": {
    "code": "TECHNICIAN_NOT_ELIGIBLE",
    "message": "Assigned staff member must be an active technician.",
    "details": null
  }
}
```

### `POST /api/requests/[id]/progress-notes`
Roles: Assigned `TECHNICIAN` only (`403 FORBIDDEN` for `INTAKE`/`COORDINATOR`, `404 NOT_FOUND` for non-assignee `TECHNICIAN`, `409 INVALID_TRANSITION` outside `ASSIGNED`).

Body (`application/json`, `.strict()`): `{ "note": string (1–2000 trimmed chars), "expectedVersion"?: number >= 1 }`.

**Request**
```json
{
  "note": "Isolated feeder B; awaiting replacement lug.",
  "expectedVersion": 4
}
```

**Response (`201 Created`)**
```json
{
  "request": {
    "id": "de8d4938-facf-4ac2-9a2d-b888709f4054",
    "reference": "REQ-000217",
    "clientRequestId": "cap-125861e7-01",
    "category": "ELECTRICAL",
    "title": "Main breaker trips under load",
    "description": "Feeder breaker trips at peak HVAC demand.",
    "priority": "URGENT",
    "status": "ASSIGNED",
    "version": 5,
    "createdAt": "2026-12-12T16:09:37.023Z",
    "dueAt": "2026-12-12T20:09:37.023Z",
    "triagedAt": "2026-12-12T16:09:37.701Z",
    "assignedAt": "2026-12-12T16:09:39.253Z",
    "resolvedAt": null,
    "closedAt": null,
    "resolutionNotes": null,
    "slaState": "ON_TRACK",
    "resolvedLate": false,
    "customer": {
      "id": "b447e3df-0b65-4ea7-b4f0-baab7204c5c8",
      "reference": "CUST-000587",
      "name": "Capture Customer 125861e7"
    },
    "location": {
      "id": "b98f4c56-1712-4225-9e0f-1990afe8e030",
      "label": "Main Substation",
      "address": "100 Galle Rd, Colombo"
    },
    "assignedStaff": {
      "id": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
      "name": "Amal Technician"
    },
    "events": [
      {
        "id": 228,
        "type": "CREATED",
        "fromStatus": null,
        "toStatus": "NEW",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.023Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 229,
        "type": "TRIAGED",
        "fromStatus": "NEW",
        "toStatus": "TRIAGED",
        "oldValue": null,
        "newValue": null,
        "note": null,
        "createdAt": "2026-12-12T16:09:37.701Z",
        "actor": {
          "id": "b51cf474-c16c-41d5-8755-a3e3c1a9c085",
          "name": "Nadia Intake"
        }
      },
      {
        "id": 230,
        "type": "ASSIGNED",
        "fromStatus": "TRIAGED",
        "toStatus": "ASSIGNED",
        "oldValue": {
          "assignedStaffId": null
        },
        "newValue": {
          "assignedStaffId": "4ba32ec4-c536-462b-9015-f06b98578d98",
          "assignedStaffName": "Kasun Technician"
        },
        "note": null,
        "createdAt": "2026-12-12T16:09:38.465Z",
        "actor": {
          "id": "9e42e04b-5e4a-492d-8338-89ac6deda90a",
          "name": "Suresh Coordinator"
        }
      },
      {
        "id": 231,
        "type": "REASSIGNED",
        "fromStatus": "ASSIGNED",
        "toStatus": "ASSIGNED",
        "oldValue": {
          "assignedStaffId": "4ba32ec4-c536-462b-9015-f06b98578d98",
          "assignedStaffName": "Kasun Technician"
        },
        "newValue": {
          "assignedStaffId": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
          "assignedStaffName": "Amal Technician"
        },
        "note": null,
        "createdAt": "2026-12-12T16:09:39.253Z",
        "actor": {
          "id": "9e42e04b-5e4a-492d-8338-89ac6deda90a",
          "name": "Suresh Coordinator"
        }
      },
      {
        "id": 232,
        "type": "PROGRESS_NOTE",
        "fromStatus": "ASSIGNED",
        "toStatus": "ASSIGNED",
        "oldValue": null,
        "newValue": null,
        "note": "Isolated feeder B; awaiting replacement lug.",
        "createdAt": "2026-12-12T16:09:40.246Z",
        "actor": {
          "id": "aa0ef093-1b59-4498-be6b-f29a8e709f3a",
          "name": "Amal Technician"
        }
      }
    ]
  }
}
```

---

### `GET /api/requests`
Roles: `INTAKE`, `COORDINATOR`, `TECHNICIAN` (`TECHNICIAN` queries are always scoped with `AND assignedStaffId = caller.id` across both `items` and `statusCounts`).

Query parameters (`.strict()`, unknown keys return `422 VALIDATION_ERROR`):
- `q` (optional trimmed string, max `200`; literal case-insensitive match on request `reference`, `title`, `customer.name`, `location.label`)
- `priority` (`URGENT | NORMAL | LOW`)
- `status` (`NEW | TRIAGED | ASSIGNED | RESOLVED | CLOSED`)
- `overdue` (`true | false`; evaluated in SQL against the single `Clock.now()` timestamp before pagination)
- `assignedStaffId` (UUID)
- `page` (integer `>= 1`, default `1`)
- `pageSize` (integer `1..50`, default `20`)

**Success (`200 OK`)** — `GET /api/requests?q=Stage2QueueCheck%20ab96ac77&page=1&pageSize=20`
```json
{
  "items": [
    {
      "id": "fd92437a-a327-452a-975d-0f02c5cbcde3",
      "reference": "REQ-000278",
      "title": "Stage2QueueCheck ab96ac77",
      "category": "ELECTRICAL",
      "priority": "URGENT",
      "status": "CLOSED",
      "customer": {
        "id": "82a6b25e-82bb-4562-a4ed-fac7f9a80ba4",
        "reference": "CUST-000747",
        "name": "Capture Stage2 ab96ac77"
      },
      "location": {
        "id": "8adcfe28-69cb-4c91-8653-60cf598c07df",
        "label": "Main Substation"
      },
      "assignedStaff": {
        "id": "0080efe7-4471-4618-b831-d23bb5853943",
        "name": "Kasun Technician"
      },
      "createdAt": "2026-12-13T07:15:13.849Z",
      "dueAt": "2026-12-13T11:15:13.849Z",
      "resolvedAt": "2026-12-13T07:15:25.572Z",
      "slaState": "COMPLETED",
      "resolvedLate": false,
      "version": 7
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "totalPages": 1,
  "statusCounts": {
    "NEW": 0,
    "TRIAGED": 0,
    "ASSIGNED": 0,
    "RESOLVED": 0,
    "CLOSED": 1
  }
}
```

**Error (`422 VALIDATION_ERROR`)** — `GET /api/requests?pageSize=99`
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid query parameters.",
    "details": {
      "issues": [
        {
          "path": "pageSize",
          "message": "Too big: expected number to be <=50",
          "code": "too_big"
        }
      ]
    }
  }
}
```

---

## Users

### `GET /api/users?role=TECHNICIAN`
Roles: `COORDINATOR` only (`401 UNAUTHENTICATED`, `403 FORBIDDEN` for `INTAKE` and `TECHNICIAN`). Query parameter `role=TECHNICIAN` is required and strictly validated (`422 VALIDATION_ERROR` otherwise). Returns only active technicians ordered by `name ASC, id ASC`.

**Success (`200 OK`)**
```json
{
  "items": [
    {
      "id": "86615f6e-09dc-4819-9e2e-2e92ace138c2",
      "name": "Amal Technician"
    },
    {
      "id": "0080efe7-4471-4618-b831-d23bb5853943",
      "name": "Kasun Technician"
    }
  ]
}
```

**Error (`422 VALIDATION_ERROR`)** — `GET /api/users?role=COORDINATOR`
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid query parameters.",
    "details": {
      "issues": [
        {
          "path": "role",
          "message": "role is required and must be TECHNICIAN.",
          "code": "invalid_value"
        }
      ]
    }
  }
}
```

---

## Demo Clock (Demo Mode Only)

### `GET /api/demo/clock`
Available **only** when `DEMO_MODE === "true"` (`404 NOT_FOUND` before authentication otherwise). When enabled, requires an authenticated active user (`INTAKE`, `COORDINATOR`, or `TECHNICIAN`; `401 UNAUTHENTICATED` when signed out).

**Success (`200 OK`, Derived from code, not captured.)**
```json
{
  "enabled": true,
  "mode": "frozen",
  "frozenAt": "2026-01-15T12:00:00.000Z",
  "now": "2026-01-15T12:00:00.000Z"
}
```

**Error (`404 NOT_FOUND`, when `DEMO_MODE !== "true"` — Derived from code, not captured.)**
```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Not found.",
    "details": null
  }
}
```

### `POST /api/demo/clock`
Available **only** when `DEMO_MODE === "true"` (`404 NOT_FOUND` before authentication otherwise). Enforces same-origin (`403 FORBIDDEN` on mismatched `Origin`) and active authenticated session (`INTAKE`, `COORDINATOR`, or `TECHNICIAN`). Strictly validates `.strict()` discriminated union payloads:
- `{ "action": "realtime" }` — clears frozen mode and returns to system time
- `{ "action": "freeze", "frozenAt": "2026-01-15T17:30:00+05:30" }` — requires ISO-8601 timestamp (`max` 64 chars) with explicit timezone (`Z` or `±HH:mm`); normalized with `toISOString()`
- `{ "action": "advance", "amount": 1, "unit": "hours" }` — positive integer `amount >= 1` and `unit` in `"seconds" | "minutes" | "hours"`, bounded by maximum converted duration of `315,360,000` seconds (10 years); advances from `frozenAt` if frozen or current time if realtime, and saves the resulting frozen timestamp

**Request (`freeze` — Derived from code, not captured.)**
```json
{
  "action": "freeze",
  "frozenAt": "2026-01-15T17:30:00+05:30"
}
```

**Success (`200 OK`, normalized UTC — Derived from code, not captured.)**
```json
{
  "enabled": true,
  "mode": "frozen",
  "frozenAt": "2026-01-15T12:00:00.000Z",
  "now": "2026-01-15T12:00:00.000Z"
}
```

**Request (`advance` — Derived from code, not captured.)**
```json
{
  "action": "advance",
  "amount": 1,
  "unit": "hours"
}
```

**Success (`200 OK`, advanced frozen UTC — Derived from code, not captured.)**
```json
{
  "enabled": true,
  "mode": "frozen",
  "frozenAt": "2026-01-15T13:00:00.000Z",
  "now": "2026-01-15T13:00:00.000Z"
}
```

**Request (`realtime` — Derived from code, not captured.)**
```json
{
  "action": "realtime"
}
```

**Success (`200 OK`, realtime mode — Derived from code, not captured.)**
```json
{
  "enabled": true,
  "mode": "realtime",
  "frozenAt": null,
  "now": "2026-12-14T00:00:00.000Z"
}
```

**Error (`422 VALIDATION_ERROR`, timezone-free timestamp — Derived from code, not captured.)**
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed.",
    "details": {
      "issues": [
        {
          "path": "frozenAt",
          "message": "frozenAt must be a valid ISO-8601 timestamp with an explicit timezone (e.g. 2026-01-15T12:00:00Z or +05:30).",
          "code": "custom"
        }
      ]
    }
  }
}
```
