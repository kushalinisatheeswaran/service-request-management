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
