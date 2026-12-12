export type CustomerStatusValue = "ACTIVE" | "INACTIVE";

export interface ContactDto {
  id: string;
  locationId: string;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface LocationDto {
  id: string;
  customerId: string;
  label: string;
  address: string;
  contacts: ContactDto[];
}

export interface CustomerListItemDto {
  id: string;
  reference: string;
  name: string;
  email: string;
  phone: string;
  status: CustomerStatusValue;
  createdAt: string;
  _count?: {
    locations?: number;
    requests?: number;
  };
}

export interface CustomerDetailDto {
  id: string;
  reference: string;
  name: string;
  email: string;
  phone: string;
  status: CustomerStatusValue;
  createdAt: string;
  locations: LocationDto[];
  _count?: {
    requests?: number;
  };
}

export interface PaginatedCustomersDto {
  items: CustomerListItemDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailSyntax(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 320 && SIMPLE_EMAIL_REGEX.test(trimmed);
}

export function validateLoginForm(input: {
  email: string;
  password: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!isValidEmailSyntax(input.email)) {
    errors.email = "Enter a valid email address.";
  }
  if (!input.password || input.password.length === 0) {
    errors.password = "Password is required.";
  }
  return errors;
}

export function validateCustomerForm(input: {
  name: string;
  email: string;
  phone: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = input.name.trim();
  const email = input.email.trim();
  const phone = input.phone.trim();

  if (!name) {
    errors.name = "Name is required.";
  } else if (name.length > 160) {
    errors.name = "Name must be 160 characters or fewer.";
  }

  if (!isValidEmailSyntax(email)) {
    errors.email = "Enter a valid email address.";
  }

  if (!phone) {
    errors.phone = "Phone number is required.";
  } else if (phone.length > 40) {
    errors.phone = "Phone number must be 40 characters or fewer.";
  }

  return errors;
}

export function buildCustomerPatchPayload(
  original: {
    name: string;
    email: string;
    phone: string;
    status: CustomerStatusValue;
  },
  draft: {
    name: string;
    email: string;
    phone: string;
    status: CustomerStatusValue;
  },
): {
  name?: string;
  email?: string;
  phone?: string;
  status?: CustomerStatusValue;
} {
  const patch: {
    name?: string;
    email?: string;
    phone?: string;
    status?: CustomerStatusValue;
  } = {};

  const nextName = draft.name.trim();
  const nextEmail = draft.email.trim();
  const nextPhone = draft.phone.trim();

  if (nextName !== original.name) {
    patch.name = nextName;
  }
  if (nextEmail !== original.email) {
    patch.email = nextEmail;
  }
  if (nextPhone !== original.phone) {
    patch.phone = nextPhone;
  }
  if (draft.status !== original.status) {
    patch.status = draft.status;
  }

  return patch;
}

export function validateContactFields(
  input: { name: string; email: string; phone: string },
  prefix = "",
): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = input.name.trim();
  const email = input.email.trim();
  const phone = input.phone.trim();

  if (!name) {
    errors[`${prefix}name`] = "Contact name is required.";
  } else if (name.length > 120) {
    errors[`${prefix}name`] = "Contact name must be 120 characters or fewer.";
  }

  if (!email && !phone) {
    errors[`${prefix}email`] = "Provide at least an email or phone number.";
  }

  if (email && !isValidEmailSyntax(email)) {
    errors[`${prefix}email`] = "Enter a valid email address.";
  }

  if (phone && phone.length > 40) {
    errors[`${prefix}phone`] = "Phone number must be 40 characters or fewer.";
  }

  return errors;
}

export function validateLocationForm(input: {
  label: string;
  address: string;
  contacts: Array<{ name: string; email: string; phone: string }>;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const label = input.label.trim();
  const address = input.address.trim();

  if (!label) {
    errors.label = "Location label is required.";
  } else if (label.length > 100) {
    errors.label = "Location label must be 100 characters or fewer.";
  }

  if (!address) {
    errors.address = "Address is required.";
  } else if (address.length > 500) {
    errors.address = "Address must be 500 characters or fewer.";
  }

  input.contacts.forEach((contact, idx) => {
    const contactErrors = validateContactFields(
      contact,
      `contacts.${idx}.`,
    );
    Object.assign(errors, contactErrors);
  });

  return errors;
}
