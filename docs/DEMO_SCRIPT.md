# Video Demonstration Script (Target Duration: 4m 30s)

> **Important Note on Verification & Rehearsal:** Planned demonstrations below are a recording script and do **not** represent completed test verification. Every browser DevTools Console example below **requires confirmation on a live pre-recording dry run** against your freshly reset development database. **Rehearse the complete walkthrough with a timer set to 4:30 before recording.** Never expose authentication cookies, passwords, or `.env` values on screen.

---

## Pre-Recording Preparation Checklist

Complete all steps **before** starting screen capture:

1. **Environment check (`.env`):** Confirm `DB_ENV="development"`, `DEMO_MODE="true"`, `DEFAULT_PHONE_REGION="LK"`, and valid dev `DATABASE_URL` / `AUTH_SECRET` without opening `.env` or printing secrets during recording.
2. **Reset & seed fresh baseline database:** Run the project's guarded dev reset command (clears app tables, resets sequences to `1`, runs Stage A + Stage B seeds, and freezes Demo Clock at `2026-01-15T12:00:00.000Z`):
   ```powershell
   $env:ALLOW_DESTRUCTIVE_DB="true"; $env:DEMO_MODE="true"; npm run db:reset -- --confirm-dev-reset
   ```
3. **Verify baseline data:**
   - Demo Clock is frozen at `2026-01-15 12:00:00 UTC`.
   - Seeded customers `CUST-000001` (`Serendib Textiles Ltd`: `Colombo Head Office` and `Biyagama Plant`), `CUST-000002` (`Ceylon Cold Logistics (Pvt) Ltd`: `Peliyagoda Hub`), and `CUST-000003` (`Lanka Harbor Marine Services`: `Galle Dockyard`) exist.
   - Seeded requests `REQ-000001`–`REQ-000007` are untouched (`REQ-000001` `OVERDUE`, `REQ-000002` `DUE_NOW`, `REQ-000003` `ON_TRACK`, `REQ-000004` `CLOSED` + `Resolved late`, `REQ-000005` `RESOLVED`, `REQ-000006` `NEW` replay fixture, `REQ-000007` `NEW`).
4. **Prepare Three Pre-Authenticated Browser Windows** *(eliminates repeated login/logout cycles during recording)*:
   - **Window 1 (Normal browser window — Intake):** Signed in as **Demo Intake** (`intake@service-demo.example`), positioned on `http://localhost:3000/customers`.
   - **Window 2 (Incognito window — Coordinator):** Signed in as **Demo Coordinator** (`coordinator@service-demo.example`), positioned on `http://localhost:3000/requests`.
   - **Window 3 (Second browser window / separate profile — Technician):** Signed in as **Demo Technician 2** (`technician2@service-demo.example`), positioned on `http://localhost:3000/my-work`.
5. **DevTools Console Preparation (Intake Window 1 & Technician Window 3):**
   - Open DevTools Console (`F12` or `Ctrl+Shift+J` on Windows / `Cmd+Option+J` on macOS) in the browser window logged in as the matching role.
   - In Chrome, if prompted when pasting for the first time, type `allow pasting` and press Enter.
   - Paste this reusable same-origin helper into **Window 1 (Intake)** and **Window 3 (Technician)** consoles (`credentials: 'same-origin'` uses the active `HttpOnly` session cookie without displaying cookies or tokens):
     ```javascript
     const j = async (url, opts = {}) => {
       const r = await fetch(url, {
         credentials: 'same-origin',
         headers: { 'Content-Type': 'application/json' },
         ...opts
       });

       const body = await r.json().catch(() => null);

       console.log(
         r.status,
         body?.error?.code ?? '',
         r.headers.get('Idempotent-Replayed')
           ? 'Idempotent-Replayed: ' + r.headers.get('Idempotent-Replayed')
           : ''
       );

       return { status: r.status, body };
     };
     ```
   - Never use `REQ-000001` for any potentially destructive API call.

---

## Timestamped Script (`00:00` – `04:30`)

### `00:00 – 00:35` | Intake Window: Roles, Multi-Location Customer, Create & Triage
- **Window:** **Window 1 (Normal — Intake)**
- **Action:**
  1. Show role navigation (`Customers`, `Requests`, `New request`) and the visible **Demo Clock** strip frozen at `2026-01-15 12:00:00 UTC`.
  2. Open **`Serendib Textiles Ltd` (`CUST-000001`)** and highlight its two distinct locations (`Colombo Head Office` and `Biyagama Plant`) and location contacts.
  3. Open **`New request`** (`/requests/new`), select `Serendib Textiles Ltd`, confirm **Service Location** populates only Serendib's two sites, choose **`Colombo Head Office`**, category **`Electrical`**, priority **`Urgent (4h SLA)`**, title `"Feeder panel overheat alarm"`, brief description, and click **`Create request`**.
  4. Point out **`REQ-000008`** and **`2026-01-15 16:00 UTC`** (`+4h` SLA), open the request, and click **`Triage request`** (`NEW -> TRIAGED`).
- **Talking Point:** *"Intake creates the request, the server assigns an atomic sequence reference and 4-hour UTC SLA deadline from the injected clock, and Intake triages it from NEW to TRIAGED."*

### `00:35 – 01:25` | Intake Window: Cross-Customer Rejection & Idempotent Replay (DevTools Console)
- **Window:** **Window 1 (Normal — Intake DevTools Console)** *(requires confirmation during pre-recording dry run)*
- **Action:**
  1. Look up Serendib's ID + `Colombo Head Office` location ID, and Ceylon Cold's `Peliyagoda Hub` location ID cleanly in the Intake Console (never hardcoding stale IDs):
     ```javascript
     const c1 = (await j('/api/customers?q=CUST-000001')).body.items[0].id;
     const locColombo = (await j(`/api/customers/${c1}/locations`)).body.items.find(l => l.label === 'Colombo Head Office').id;
     const c2 = (await j('/api/customers?q=CUST-000002')).body.items[0].id;
     const locPeliyagoda = (await j(`/api/customers/${c2}/locations`)).body.items.find(l => l.label === 'Peliyagoda Hub').id;
     ```
  2. **Cross-customer location check (`422 LOCATION_CUSTOMER_MISMATCH`):**
     ```javascript
     await j('/api/requests', {
       method: 'POST',
       body: JSON.stringify({
         clientRequestId: 'demo-cross-loc-01',
         customerId: c1,
         locationId: locPeliyagoda,
         category: 'GENERAL',
         title: 'Cross-customer location check',
         description: 'Verifies location ownership and composite FK.',
         priority: 'NORMAL'
       })
     });
     ```
     -> Confirm console prints `422 LOCATION_CUSTOMER_MISMATCH`.
  3. **Idempotent replay using exact original seeded `demo-replay-req-0001` payload (`200` + `Idempotent-Replayed: true`):**
     ```javascript
     const replayPayload = {
       clientRequestId: 'demo-replay-req-0001',
       customerId: c1,
       locationId: locColombo,
       category: 'GENERAL',
       title: '[SEED] Replay demo intake inspection request',
       description: 'Baseline intake request created with fixed clientRequestId for idempotency replay demonstration.',
       priority: 'NORMAL'
     };
     const replayRes = await j('/api/requests', { method: 'POST', body: JSON.stringify(replayPayload) });
     console.log(replayRes.body?.request?.reference);
     ```
     -> Confirm console prints `200`, `Idempotent-Replayed: true`, and `REQ-000006`.
  4. **Same idempotency key with changed `title` (`422 IDEMPOTENCY_KEY_REUSED`):**
     ```javascript
     await j('/api/requests', {
       method: 'POST',
       body: JSON.stringify({ ...replayPayload, title: '[SEED] Replay demo intake inspection request (changed)' })
     });
     ```
     -> Confirm console prints `422 IDEMPOTENCY_KEY_REUSED`.
- **Talking Point:** *"Server checks block cross-customer locations cleanly, replay an identical clientRequestId with 200 and Idempotent-Replayed: true returning REQ-000006, and reject key reuse with changed payloads."*

### `01:25 – 02:05` | Coordinator Window (Incognito): Assignment & Reassignment
- **Window:** **Window 2 (Incognito — Coordinator)**
- **Action:**
  1. Refresh `/requests`, open **`REQ-000008`** (`TRIAGED`).
  2. Assign to **`Demo Technician 1`** (`TRIAGED -> ASSIGNED`).
  3. Immediately open **Reassign Technician**, confirm current assignee (`Demo Technician 1`) is excluded from options, select **`Demo Technician 2`**, and click **`Reassign`** (`ASSIGNED -> ASSIGNED`, appending a `REASSIGNED` event).
- **Talking Point:** *"Coordinator assigns an active technician and can reassign cleanly with a full audit event while excluding the current assignee."*

### `02:05 – 03:05` | Technician Window: Blank-Notes 422, UI Resolve & Forbidden Close (403)
- **Window:** **Window 3 (Second Browser — Demo Technician 2)** *(requires confirmation during pre-recording dry run)*
- **Action:**
  1. Refresh **`My work`** (`/my-work`), highlight that Technician 2 sees only assigned work (no `Customers`, `Requests`, or `REQ-000001`), and open **`REQ-000008`** (customer renders as plain text, not a link).
  2. In Technician Console, load `REQ-000008`'s ID and current version, then test **whitespace-only resolution notes** (`422 RESOLUTION_NOTES_REQUIRED`):
     ```javascript
     const r8 = (await j('/api/requests?q=Feeder+panel')).body.items[0];
     await j(`/api/requests/${r8.id}/status`, {
       method: 'PATCH',
       body: JSON.stringify({ status: 'RESOLVED', resolutionNotes: '   ', expectedVersion: r8.version })
     });
     ```
     -> Confirm console prints `422 RESOLUTION_NOTES_REQUIRED`. *(Never run this on `REQ-000001`.)*
  3. Return to the **`REQ-000008`** UI, enter a progress note (`"Isolated sub-breaker and replaced lug."` -> **`Add note`**), then enter **`Resolution notes`**: `"Torque-checked terminals and verified load stability."` and click **`Resolve request`** (`ASSIGNED -> RESOLVED`). Notice **`Close request`** is absent for Technician.
  4. In Technician Console, fetch the updated version and attempt **`CLOSED` as Technician** (`403 FORBIDDEN`):
     ```javascript
     const r8After = (await j(`/api/requests/${r8.id}`)).body.request;
     await j(`/api/requests/${r8.id}/status`, {
       method: 'PATCH',
       body: JSON.stringify({ status: 'CLOSED', expectedVersion: r8After.version })
     });
     ```
     -> Confirm console prints `403 FORBIDDEN`.
- **Talking Point:** *"Technician is isolated to assigned work, blank resolution notes fail validation, valid resolution works in UI, and Coordinator closure cannot be bypassed via the API."*

### `03:05 – 03:35` | Coordinator Window (Incognito): Closure & Chronological Timeline
- **Window:** **Window 2 (Incognito — Coordinator)**
- **Action:**
  1. Refresh **`REQ-000008`**, click **`Close request`** -> confirm (`RESOLVED -> CLOSED`).
  2. Scroll through **`Activity Timeline`** (`CREATED -> TRIAGED -> ASSIGNED -> REASSIGNED -> PROGRESS_NOTE -> RESOLVED -> CLOSED`) showing UTC timestamps, actor names, and notes, with no further actions shown on `CLOSED`.
- **Talking Point:** *"Coordinator closes the resolved request, completing the full immutable timeline."*

### `03:35 – 04:30` | Coordinator Window: SLA Boundaries, Overdue Filter & Quick Jumps
- **Window:** **Window 2 (Incognito — Coordinator)**
- **Action:**
  1. Navigate to **`Requests`** (`/requests`) at frozen `2026-01-15 12:00:00 UTC`. Point out:
     - `REQ-000001` (`Overdue`, due `11:59 UTC`)
     - `REQ-000002` (`Due now`, due `12:00 UTC`)
     - `REQ-000003` (`On track`, due `12:00:01 UTC`)
     - `REQ-000004` (`Closed`, **`Completed`** + **`Resolved late`**, never `Overdue`)
  2. Toggle **`Overdue only`** -> confirm only `REQ-000001` appears and completed `REQ-000004`/`REQ-000008` stay excluded. Reset filters.
  3. Open **`REQ-000003`** and step through the quick-jump buttons:
     - **`Due - 1 s`** -> SLA badge displays **`On track`** (`12:00:00 UTC`)
     - **`At due time`** -> SLA badge displays **`Due now`** (`12:00:01 UTC`)
     - **`Due + 1 s`** -> SLA badge displays **`Overdue`** (`12:00:02 UTC`)
  4. Optionally reset Demo Clock back to `2026-01-15T12:00:00Z` to wrap up cleanly.
- **Closing Talking Point:** *"At exactly dueAt the server reports Due now, strictly past dueAt is Overdue, and completed requests never show as overdue—completing our walkthrough."*
