import { describe, expect, it } from "vitest";
import {
  ApiError,
  apiFetchWithMeta,
  isIdempotencyKeyReusedError,
  isIdempotentReplayed,
} from "@/lib/api-client";
import {
  canAccessRequests,
  canCreateRequest,
  getNavItemsForRole,
  resolvePostLoginPath,
} from "@/lib/auth-routing";
import {
  buildRequestQueueQueryParams,
  DESCRIPTION_MAX_LENGTH,
  formatRequestDisplayTitle,
  formatUtcTimestamp,
  getSlaBadgeMeta,
  REQUEST_CATEGORIES,
  TITLE_MAX_LENGTH,
  validateNewRequestForm,
} from "@/lib/request-helpers";

describe("Stage 3A Request Frontend Helpers", () => {
  describe("buildRequestQueueQueryParams", () => {
    it("omits empty filters and includes active filters", () => {
      const emptyParams = buildRequestQueueQueryParams({
        q: "   ",
        priority: "",
        status: "",
        overdueOnly: false,
        assignedStaffId: "",
        page: 1,
        pageSize: 20,
      });
      expect(emptyParams.toString()).toBe("page=1&pageSize=20");

      const activeParams = buildRequestQueueQueryParams({
        q: "  REQ-000012 ",
        priority: "URGENT",
        status: "ASSIGNED",
        overdueOnly: true,
        assignedStaffId: "11111111-1111-1111-1111-111111111111",
        page: 2,
        pageSize: 25,
      });
      expect(activeParams.get("q")).toBe("REQ-000012");
      expect(activeParams.get("priority")).toBe("URGENT");
      expect(activeParams.get("status")).toBe("ASSIGNED");
      expect(activeParams.get("overdue")).toBe("true");
      expect(activeParams.get("assignedStaffId")).toBe(
        "11111111-1111-1111-1111-111111111111",
      );
      expect(activeParams.get("page")).toBe("2");
      expect(activeParams.get("pageSize")).toBe("25");
    });

    it("clamps page >= 1 and pageSize within 1..50", () => {
      const clamped = buildRequestQueueQueryParams({
        page: 0,
        pageSize: 200,
      });
      expect(clamped.get("page")).toBe("1");
      expect(clamped.get("pageSize")).toBe("50");
    });
  });

  describe("getSlaBadgeMeta", () => {
    it("maps ON_TRACK, DUE_NOW, OVERDUE, and COMPLETED states without showing completed as overdue", () => {
      const onTrack = getSlaBadgeMeta("ON_TRACK", false);
      expect(onTrack.label).toBe("On track");
      expect(onTrack.showResolvedLate).toBe(false);

      const dueNow = getSlaBadgeMeta("DUE_NOW", false);
      expect(dueNow.label).toBe("Due now");
      expect(dueNow.showResolvedLate).toBe(false);

      const overdue = getSlaBadgeMeta("OVERDUE", false);
      expect(overdue.label).toBe("Overdue");
      expect(overdue.showResolvedLate).toBe(false);

      const completedOnTime = getSlaBadgeMeta("COMPLETED", false);
      expect(completedOnTime.label).toBe("Completed");
      expect(completedOnTime.showResolvedLate).toBe(false);

      const completedLate = getSlaBadgeMeta("COMPLETED", true);
      expect(completedLate.label).toBe("Completed");
      expect(completedLate.showResolvedLate).toBe(true);
    });
  });

  describe("formatUtcTimestamp", () => {
    it("formats ISO strings and Date objects in explicit UTC", () => {
      expect(formatUtcTimestamp("2026-01-15T16:05:00.000Z")).toBe(
        "2026-01-15 16:05 UTC",
      );
      expect(formatUtcTimestamp("2026-01-15T23:30:00+05:30")).toBe(
        "2026-01-15 18:00 UTC",
      );
      expect(formatUtcTimestamp(new Date("2026-02-01T00:00:00.000Z"))).toBe(
        "2026-02-01 00:00 UTC",
      );
      expect(formatUtcTimestamp(null)).toBe("—");
      expect(formatUtcTimestamp("not-a-date")).toBe("—");
    });
  });

  describe("validateNewRequestForm", () => {
    it("accepts valid form data using shared category allow-list", () => {
      const errors = validateNewRequestForm({
        customerId: "cust-1",
        locationId: "loc-1",
        category: REQUEST_CATEGORIES[0],
        priority: "URGENT",
        title: "Chiller unit leak",
        description: "Water pooling under main unit.",
      });
      expect(errors).toEqual({});
    });

    it("enforces required fields, enums, and backend max lengths", () => {
      const missingErrors = validateNewRequestForm({
        customerId: "  ",
        locationId: "",
        category: "INVALID_CATEGORY",
        priority: "HIGH",
        title: "   ",
        description: "",
      });
      expect(missingErrors.customerId).toBeTruthy();
      expect(missingErrors.locationId).toBeTruthy();
      expect(missingErrors.category).toBeTruthy();
      expect(missingErrors.priority).toBeTruthy();
      expect(missingErrors.title).toBeTruthy();
      expect(missingErrors.description).toBeTruthy();

      const lengthErrors = validateNewRequestForm({
        customerId: "cust-1",
        locationId: "loc-1",
        category: "HVAC",
        priority: "NORMAL",
        title: "a".repeat(TITLE_MAX_LENGTH + 1),
        description: "b".repeat(DESCRIPTION_MAX_LENGTH + 1),
      });
      expect(lengthErrors.title).toContain(String(TITLE_MAX_LENGTH));
      expect(lengthErrors.description).toContain(
        String(DESCRIPTION_MAX_LENGTH),
      );
    });
  });

  describe("Request navigation & route guards", () => {
    it("exposes role navigation and protects /requests, /requests/new, and /my-work", () => {
      expect(canAccessRequests("INTAKE")).toBe(true);
      expect(canAccessRequests("COORDINATOR")).toBe(true);
      expect(canAccessRequests("TECHNICIAN")).toBe(false);

      expect(canCreateRequest("INTAKE")).toBe(true);
      expect(canCreateRequest("COORDINATOR")).toBe(false);
      expect(canCreateRequest("TECHNICIAN")).toBe(false);

      expect(getNavItemsForRole("INTAKE").map((i) => i.label)).toEqual([
        "Customers",
        "Requests",
        "New request",
      ]);
      expect(getNavItemsForRole("COORDINATOR").map((i) => i.label)).toEqual([
        "Customers",
        "Requests",
      ]);
      expect(getNavItemsForRole("TECHNICIAN").map((i) => i.label)).toEqual([
        "My work",
      ]);

      expect(resolvePostLoginPath("INTAKE", "/requests/new")).toBe(
        "/requests/new",
      );
      expect(resolvePostLoginPath("COORDINATOR", "/requests/new")).toBe(
        "/customers",
      );
      expect(resolvePostLoginPath("COORDINATOR", "/requests")).toBe("/requests");
      expect(resolvePostLoginPath("TECHNICIAN", "/requests")).toBe("/my-work");
      expect(resolvePostLoginPath("TECHNICIAN", "/requests/req-1")).toBe(
        "/requests/req-1",
      );
      expect(resolvePostLoginPath("COORDINATOR", "/requests/new?foo=1")).toBe(
        "/customers",
      );
    });
  });

  describe("Idempotency response header and error helpers", () => {
    it("detects Idempotent-Replayed header and IDEMPOTENCY_KEY_REUSED errors", async () => {
      const headersTrue = new Headers({ "Idempotent-Replayed": "true" });
      const headersFalse = new Headers({ "Idempotent-Replayed": "false" });
      expect(isIdempotentReplayed(headersTrue)).toBe(true);
      expect(isIdempotentReplayed(headersFalse)).toBe(false);
      expect(isIdempotentReplayed(new Headers())).toBe(false);

      const result = await apiFetchWithMeta<{ reference: string }>(
        "/api/requests",
        {
          method: "POST",
          body: { title: "Test" },
          fetchImpl: async () =>
            new Response(JSON.stringify({ reference: "REQ-000001" }), {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "Idempotent-Replayed": "true",
              },
            }),
        },
      );
      expect(result.status).toBe(200);
      expect(result.data.reference).toBe("REQ-000001");
      expect(isIdempotentReplayed(result.headers)).toBe(true);

      const reusedErr = new ApiError(
        422,
        "IDEMPOTENCY_KEY_REUSED",
        "This key was already used with a different payload.",
      );
      const otherErr = new ApiError(422, "CUSTOMER_INACTIVE", "Inactive.");
      expect(isIdempotencyKeyReusedError(reusedErr)).toBe(true);
      expect(isIdempotencyKeyReusedError(otherErr)).toBe(false);
      expect(isIdempotencyKeyReusedError(new Error("Network error"))).toBe(
        false,
      );
    });
  });

  describe("formatRequestDisplayTitle", () => {
    it("hides only the leading [SEED] prefix while preserving other text and brackets", () => {
      expect(
        formatRequestDisplayTitle("[SEED] On-track low plumbing valve inspect"),
      ).toBe("On-track low plumbing valve inspect");
      expect(formatRequestDisplayTitle("[SEED]   Extra spaces")).toBe(
        "Extra spaces",
      );
      expect(formatRequestDisplayTitle("[URGENT] Chiller panel alarm")).toBe(
        "[URGENT] Chiller panel alarm",
      );
      expect(formatRequestDisplayTitle("Fix [SEED] panel alarm")).toBe(
        "Fix [SEED] panel alarm",
      );
      expect(formatRequestDisplayTitle("[SEEDING] Valve inspection")).toBe(
        "[SEEDING] Valve inspection",
      );
      expect(formatRequestDisplayTitle("Regular request title")).toBe(
        "Regular request title",
      );
    });
  });
});
