import { describe, expect, it, vi } from "vitest";
import {
  ApiError,
  apiFetch,
  extractDuplicateMatches,
  extractFieldErrors,
  getSafeUserErrorMessage,
  parseApiErrorResponse,
} from "@/lib/api-client";
import {
  canAccessCustomers,
  canAccessRequests,
  canCreateRequest,
  canManageCustomers,
  getDefaultRouteForRole,
  getNavItemsForRole,
  resolvePostLoginPath,
  sanitizeReturnPath,
} from "@/lib/auth-routing";
import {
  buildCustomerPatchPayload,
  validateContactFields,
  validateCustomerForm,
  validateLocationForm,
  validateLoginForm,
} from "@/lib/customer-validation";

describe("Day 2 Phase 2 Frontend Helpers Unit Tests", () => {
  describe("API error parsing & 401 handling", () => {
    it("parses { error: { code, message, details } } envelope into ApiError", async () => {
      const response = Response.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Validation failed.",
            details: {
              issues: [
                { path: "phone", message: "Invalid phone number.", code: "invalid_format" },
                { path: "email", message: "Invalid email address.", code: "invalid_format" },
              ],
            },
          },
        },
        { status: 422 },
      );

      const err = await parseApiErrorResponse(response);
      expect(err).toBeInstanceOf(ApiError);
      expect(err.status).toBe(422);
      expect(err.code).toBe("VALIDATION_ERROR");
      expect(err.message).toBe("Validation failed.");
      expect(extractFieldErrors(err)).toEqual({
        phone: "Invalid phone number.",
        email: "Invalid email address.",
      });
    });

    it("extracts duplicate matches from 409 DUPLICATE_WARNING and hides 500 internals", async () => {
      const dupErr = new ApiError(409, "DUPLICATE_WARNING", "Potential duplicate.", {
        matches: [
          {
            customerId: "c1",
            customerReference: "CUST-000001",
            customerName: "Acme Corp",
            matchedField: "email",
            source: "customer",
          },
          { malformed: true },
        ],
      });

      expect(extractDuplicateMatches(dupErr)).toEqual([
        {
          customerId: "c1",
          customerReference: "CUST-000001",
          customerName: "Acme Corp",
          matchedField: "email",
          source: "customer",
        },
      ]);

      const serverResp = Response.json(
        { error: { code: "INTERNAL_ERROR", message: "pg_hba raw detail", details: null } },
        { status: 500 },
      );
      const serverErr = await parseApiErrorResponse(serverResp);
      expect(getSafeUserErrorMessage(serverErr)).toBe(
        "Something went wrong on the server. Please try again.",
      );
      expect(getSafeUserErrorMessage(serverErr)).not.toContain("pg_hba");
    });

    it("handles 401 by triggering unauthorized callback only when redirectOn401 !== false", async () => {
      const mockFetch = vi.fn(async () =>
        Response.json(
          { error: { code: "UNAUTHENTICATED", message: "Authentication required.", details: null } },
          { status: 401 },
        ),
      );

      const onUnauthorized = vi.fn();

      // Default redirectOn401: triggers unauthorized handler
      await expect(
        apiFetch("/api/customers", {
          fetchImpl: mockFetch as unknown as typeof fetch,
          onUnauthorized,
        }),
      ).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
      expect(onUnauthorized).toHaveBeenCalledTimes(1);

      // redirectOn401: false (used for /api/auth/me and /api/auth/login) must NOT redirect
      onUnauthorized.mockClear();
      await expect(
        apiFetch("/api/auth/me", {
          redirectOn401: false,
          fetchImpl: mockFetch as unknown as typeof fetch,
          onUnauthorized,
        }),
      ).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
      expect(onUnauthorized).not.toHaveBeenCalled();
    });
  });

  describe("Form validation helpers & PATCH diff builder", () => {
    it("validates login, customer, location, and contact forms", () => {
      expect(validateLoginForm({ email: "bad", password: "" })).toEqual({
        email: "Enter a valid email address.",
        password: "Password is required.",
      });
      expect(validateLoginForm({ email: "a@b.com", password: "secret" })).toEqual({});

      expect(validateCustomerForm({ name: "  ", email: "nope", phone: "" })).toEqual({
        name: "Name is required.",
        email: "Enter a valid email address.",
        phone: "Phone number is required.",
      });
      expect(
        validateCustomerForm({ name: "Acme", email: "ops@acme.lk", phone: "0771234567" }),
      ).toEqual({});

      expect(validateContactFields({ name: "Kasun", email: "", phone: "" })).toEqual({
        email: "Provide at least an email or phone number.",
      });
      expect(
        validateContactFields({ name: "Kasun", email: "", phone: "0771234567" }),
      ).toEqual({});

      expect(
        validateLocationForm({
          label: "",
          address: "",
          contacts: [{ name: "", email: "bad", phone: "" }],
        }),
      ).toEqual({
        label: "Location label is required.",
        address: "Address is required.",
        "contacts.0.name": "Contact name is required.",
        "contacts.0.email": "Enter a valid email address.",
      });
    });

    it("buildCustomerPatchPayload sends only changed fields", () => {
      const original = {
        name: "Acme Ltd",
        email: "ops@acme.lk",
        phone: "077-123-4567",
        status: "ACTIVE" as const,
      };

      expect(buildCustomerPatchPayload(original, { ...original })).toEqual({});
      expect(
        buildCustomerPatchPayload(original, {
          name: "  Acme Ltd  ",
          email: "ops@acme.lk",
          phone: "077-999-0000",
          status: "INACTIVE",
        }),
      ).toEqual({
        phone: "077-999-0000",
        status: "INACTIVE",
      });
    });
  });

  describe("Role-based visibility & redirect helpers", () => {
    it("computes role-based access and navigation items", () => {
      expect(canAccessCustomers("INTAKE")).toBe(true);
      expect(canAccessCustomers("COORDINATOR")).toBe(true);
      expect(canAccessCustomers("TECHNICIAN")).toBe(false);

      expect(canManageCustomers("INTAKE")).toBe(true);
      expect(canManageCustomers("COORDINATOR")).toBe(false);
      expect(canManageCustomers("TECHNICIAN")).toBe(false);

      expect(canAccessRequests("INTAKE")).toBe(true);
      expect(canAccessRequests("COORDINATOR")).toBe(true);
      expect(canAccessRequests("TECHNICIAN")).toBe(false);

      expect(canCreateRequest("INTAKE")).toBe(true);
      expect(canCreateRequest("COORDINATOR")).toBe(false);
      expect(canCreateRequest("TECHNICIAN")).toBe(false);

      expect(getNavItemsForRole("INTAKE").map((i) => i.href)).toEqual([
        "/customers",
        "/requests",
        "/requests/new",
      ]);
      expect(getNavItemsForRole("COORDINATOR").map((i) => i.href)).toEqual([
        "/customers",
        "/requests",
      ]);
      expect(getNavItemsForRole("TECHNICIAN").map((i) => i.href)).toEqual([
        "/my-work",
      ]);
    });

    it("sanitizes return paths and resolves role-safe redirects", () => {
      expect(getDefaultRouteForRole("INTAKE")).toBe("/customers");
      expect(getDefaultRouteForRole("COORDINATOR")).toBe("/customers");
      expect(getDefaultRouteForRole("TECHNICIAN")).toBe("/my-work");

      expect(sanitizeReturnPath("/customers/123")).toBe("/customers/123");
      expect(sanitizeReturnPath("//evil.example")).toBeNull();
      expect(sanitizeReturnPath("/\\evil.example")).toBeNull();
      expect(sanitizeReturnPath("https://evil.example/customers")).toBeNull();
      expect(sanitizeReturnPath("/login")).toBeNull();

      expect(resolvePostLoginPath("INTAKE", "/customers/123")).toBe("/customers/123");
      expect(resolvePostLoginPath("INTAKE", "/requests/new")).toBe("/requests/new");
      expect(resolvePostLoginPath("INTAKE", "/my-work")).toBe("/customers");
      expect(resolvePostLoginPath("COORDINATOR", "/customers/new")).toBe("/customers");
      expect(resolvePostLoginPath("COORDINATOR", "/requests")).toBe("/requests");
      expect(resolvePostLoginPath("COORDINATOR", "/requests/new")).toBe("/customers");
      expect(resolvePostLoginPath("TECHNICIAN", "/customers")).toBe("/my-work");
      expect(resolvePostLoginPath("TECHNICIAN", "/requests")).toBe("/my-work");
      expect(resolvePostLoginPath("TECHNICIAN", "/my-work")).toBe("/my-work");
      expect(resolvePostLoginPath("INTAKE", "//attacker.example")).toBe("/customers");
    });
  });
});
