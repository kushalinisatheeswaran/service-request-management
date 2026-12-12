/**
 * Canonical allow-list of field-service request categories.
 * Validated strictly on request creation and intake editing.
 */
export const REQUEST_CATEGORIES = [
  "PLUMBING",
  "ELECTRICAL",
  "HVAC",
  "NETWORK",
  "INSTALLATION",
  "GENERAL",
] as const;

export type RequestCategory = (typeof REQUEST_CATEGORIES)[number];

export const REQUEST_CATEGORY_LABELS: Record<RequestCategory, string> = {
  PLUMBING: "Plumbing & Water Systems",
  ELECTRICAL: "Electrical & Power Distribution",
  HVAC: "Heating, Ventilation & Air Conditioning",
  NETWORK: "Network & Connectivity",
  INSTALLATION: "Equipment Installation & Commissioning",
  GENERAL: "General Facility Maintenance",
};

export function isValidRequestCategory(
  value: string,
): value is RequestCategory {
  return (REQUEST_CATEGORIES as readonly string[]).includes(value);
}
