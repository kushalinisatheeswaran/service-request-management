import { afterEach, describe, expect, it } from "vitest";
import {
  getDefaultPhoneRegion,
  normalizeEmail,
  normalizePhone,
  normalizePhoneForSearch,
} from "@/server/domain/normalize";
import { AppError } from "@/server/errors";
import {
  createContactSchema,
  createCustomerSchema,
  createLocationSchema,
  toContactDto,
  toCustomerDto,
  toLocationDto,
  updateCustomerSchema,
} from "@/server/services/customer.service";

describe("Day 2 Normalization & Strict Validation Unit Tests", () => {
  const originalRegion = process.env.DEFAULT_PHONE_REGION;

  afterEach(() => {
    if (originalRegion === undefined) {
      delete process.env.DEFAULT_PHONE_REGION;
    } else {
      process.env.DEFAULT_PHONE_REGION = originalRegion;
    }
  });

  it("CU01-unit: normalizes email by trimming and lowercasing while preserving trimmed original", () => {
    const result = normalizeEmail("  Alice@Example.COM  ");
    expect(result).toEqual({
      original: "Alice@Example.COM",
      normalized: "alice@example.com",
    });
  });

  it("CU01-unit: normalizes Sri Lankan phone variants to identical E.164 value", () => {
    process.env.DEFAULT_PHONE_REGION = "LK";

    const v1 = normalizePhone(" +94 77 123 4567 ");
    const v2 = normalizePhone("0771234567");
    const v3 = normalizePhone("077-123-4567");

    expect(v1).toEqual({ original: "+94 77 123 4567", normalized: "+94771234567" });
    expect(v2).toEqual({ original: "0771234567", normalized: "+94771234567" });
    expect(v3).toEqual({ original: "077-123-4567", normalized: "+94771234567" });
  });

  it("respects configurable DEFAULT_PHONE_REGION", () => {
    process.env.DEFAULT_PHONE_REGION = "US";
    expect(getDefaultPhoneRegion()).toBe("US");
    expect(normalizePhone("(415) 555-2671")).toEqual({
      original: "(415) 555-2671",
      normalized: "+14155552671",
    });

    process.env.DEFAULT_PHONE_REGION = "LK";
    expect(getDefaultPhoneRegion()).toBe("LK");
  });

  it("CU07-unit: rejects invalid emails and invalid phone numbers with 422 VALIDATION_ERROR", () => {
    process.env.DEFAULT_PHONE_REGION = "LK";

    for (const badEmail of ["", "not-an-email", "missing@", "@domain.com"]) {
      expect(() => normalizeEmail(badEmail)).toThrow(AppError);
      try {
        normalizeEmail(badEmail);
      } catch (err) {
        expect((err as AppError).status).toBe(422);
        expect((err as AppError).code).toBe("VALIDATION_ERROR");
      }
    }

    for (const badPhone of ["", "123", "not-a-phone", "0000000000"]) {
      expect(() => normalizePhone(badPhone)).toThrow(AppError);
      try {
        normalizePhone(badPhone);
      } catch (err) {
        expect((err as AppError).status).toBe(422);
        expect((err as AppError).code).toBe("VALIDATION_ERROR");
      }
    }
  });

  it("normalizes phone search fragments cleanly", () => {
    process.env.DEFAULT_PHONE_REGION = "LK";
    expect(normalizePhoneForSearch("077 123 4567")).toBe("+94771234567");
    expect(normalizePhoneForSearch("77123")).toBe("77123");
    expect(normalizePhoneForSearch("Alice")).toBeNull();
  });

  it("enforces strict Zod schemas (trims strings, rejects unknown fields and empty patches)", () => {
    const parsed = createCustomerSchema.parse({
      name: "  Acme Corp  ",
      email: "  ops@acme.test ",
      phone: " 0771234567 ",
    });
    expect(parsed.name).toBe("Acme Corp");

    expect(
      createCustomerSchema.safeParse({
        name: "Acme",
        email: "ops@acme.test",
        phone: "0771234567",
        unexpected: true,
      }).success,
    ).toBe(false);

    expect(updateCustomerSchema.safeParse({}).success).toBe(false);
    expect(
      createLocationSchema.safeParse({
        label: "HQ",
        address: "1 Main St",
        extra: 1,
      }).success,
    ).toBe(false);
    expect(
      createContactSchema.safeParse({
        name: "Bob",
        extra: 1,
      }).success,
    ).toBe(false);
  });

  it("whitelist DTO mappers never expose emailNormalized or phoneNormalized while keeping original email and phone", () => {
    const contactRecord = {
      id: "c1",
      locationId: "l1",
      name: "Kasun",
      email: "Kasun@Example.COM",
      emailNormalized: "kasun@example.com",
      phone: "077-123-4567",
      phoneNormalized: "+94771234567",
    };
    const locationRecord = {
      id: "l1",
      customerId: "cust1",
      label: "HQ",
      address: "1 Main St",
      contacts: [contactRecord],
    };
    const customerRecord = {
      id: "cust1",
      reference: "CUST-000001",
      name: "Acme",
      email: "Ops@Acme.COM",
      emailNormalized: "ops@acme.com",
      phone: "+94 77 123 4567",
      phoneNormalized: "+94771234567",
      status: "ACTIVE" as const,
      createdAt: new Date("2026-01-15T12:00:00.000Z"),
      locations: [locationRecord],
    };

    const contactDto = toContactDto(contactRecord);
    expect(contactDto).toEqual({
      id: "c1",
      locationId: "l1",
      name: "Kasun",
      email: "Kasun@Example.COM",
      phone: "077-123-4567",
    });
    expect("emailNormalized" in contactDto).toBe(false);
    expect("phoneNormalized" in contactDto).toBe(false);

    const locationDto = toLocationDto(locationRecord);
    expect(locationDto.contacts).toHaveLength(1);
    expect("emailNormalized" in locationDto.contacts[0]).toBe(false);
    expect("phoneNormalized" in locationDto.contacts[0]).toBe(false);

    const customerDto = toCustomerDto(customerRecord);
    expect(customerDto.email).toBe("Ops@Acme.COM");
    expect(customerDto.phone).toBe("+94 77 123 4567");
    expect("emailNormalized" in customerDto).toBe(false);
    expect("phoneNormalized" in customerDto).toBe(false);
    expect("emailNormalized" in customerDto.locations![0].contacts[0]).toBe(false);
    expect("phoneNormalized" in customerDto.locations![0].contacts[0]).toBe(false);
  });
});
