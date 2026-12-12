import {
  type CountryCode,
  isSupportedCountry,
  parsePhoneNumberFromString,
} from "libphonenumber-js";
import { z } from "zod";
import { validationError } from "@/server/errors";

const emailCheckSchema = z.string().trim().email().max(320);

export interface NormalizedValue {
  original: string;
  normalized: string;
}

export function getDefaultPhoneRegion(
  explicitRegion?: string | null,
): CountryCode {
  const candidate = (
    explicitRegion ??
    process.env.DEFAULT_PHONE_REGION ??
    "LK"
  )
    .trim()
    .toUpperCase();

  if (isSupportedCountry(candidate)) {
    return candidate;
  }

  return "LK";
}

export function normalizeEmail(
  raw: string,
  fieldPath = "email",
): NormalizedValue {
  const trimmed = raw.trim();
  const parsed = emailCheckSchema.safeParse(trimmed);
  if (!parsed.success) {
    throw validationError("Validation failed.", {
      issues: [
        {
          path: fieldPath,
          message: "Invalid email address.",
          code: "invalid_format",
        },
      ],
    });
  }

  return {
    original: trimmed,
    normalized: trimmed.toLowerCase(),
  };
}

export function normalizePhone(
  raw: string,
  options: { region?: string | null; fieldPath?: string } = {},
): NormalizedValue {
  const fieldPath = options.fieldPath ?? "phone";
  const trimmed = raw.trim();

  if (!trimmed || trimmed.length > 40) {
    throw validationError("Validation failed.", {
      issues: [
        {
          path: fieldPath,
          message: "Invalid phone number.",
          code: "invalid_format",
        },
      ],
    });
  }

  const region = getDefaultPhoneRegion(options.region);
  const parsed = parsePhoneNumberFromString(trimmed, region);

  if (!parsed || !parsed.isValid()) {
    throw validationError("Validation failed.", {
      issues: [
        {
          path: fieldPath,
          message: "Invalid phone number.",
          code: "invalid_format",
        },
      ],
    });
  }

  return {
    original: trimmed,
    normalized: parsed.number,
  };
}

export function normalizePhoneForSearch(
  raw: string,
  region?: string | null,
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const parsed = parsePhoneNumberFromString(
    trimmed,
    getDefaultPhoneRegion(region),
  );
  if (parsed?.isValid()) {
    return parsed.number;
  }

  // Allow partial phone fragments if query consists of phone-like characters
  if (/^[+\d\s().-]+$/.test(trimmed)) {
    const compacted = trimmed.replace(/[\s().-]/g, "");
    if (compacted.replace(/^\+/, "").length >= 3) {
      return compacted;
    }
  }

  return null;
}
