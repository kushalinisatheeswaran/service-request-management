"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSession } from "@/components/session-provider";
import { Button } from "@/components/ui/button";
import { DuplicateWarningDialog } from "@/components/ui/duplicate-warning-dialog";
import { ErrorMessage } from "@/components/ui/error-message";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import {
  ApiError,
  apiFetch,
  extractDuplicateMatches,
  extractFieldErrors,
  getSafeUserErrorMessage,
  type DuplicateMatchItem,
} from "@/lib/api-client";
import {
  canAccessCustomers,
  canManageCustomers,
} from "@/lib/auth-routing";
import {
  buildCustomerPatchPayload,
  validateContactFields,
  validateCustomerForm,
  validateLocationForm,
  type ContactDto,
  type CustomerDetailDto,
  type CustomerStatusValue,
  type LocationDto,
} from "@/lib/customer-validation";

type DuplicateRetryAction =
  | {
      kind: "editCustomer";
      payload: {
        name?: string;
        email?: string;
        phone?: string;
        status?: CustomerStatusValue;
      };
    }
  | {
      kind: "addLocation";
      payload: {
        label: string;
        address: string;
        contacts?: Array<{ name: string; email?: string; phone?: string }>;
      };
    }
  | {
      kind: "addContact";
      locationId: string;
      payload: {
        name: string;
        email?: string;
        phone?: string;
      };
    };

interface DraftContactRow {
  name: string;
  email: string;
  phone: string;
}

export function CustomerDetailClient({ customerId }: { customerId: string }) {
  const { user, status: sessionStatus } = useSession();
  const canEdit = canManageCustomers(user?.role);

  const [customer, setCustomer] = useState<CustomerDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Edit customer form state
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editStatus, setEditStatus] = useState<CustomerStatusValue>("ACTIVE");
  const [editFieldErrors, setEditFieldErrors] = useState<Record<string, string>>(
    {},
  );
  const [editError, setEditError] = useState<string | null>(null);
  const [editPending, setEditPending] = useState(false);

  // Add location form state
  const [locLabel, setLocLabel] = useState("");
  const [locAddress, setLocAddress] = useState("");
  const [locContacts, setLocContacts] = useState<DraftContactRow[]>([]);
  const [locFieldErrors, setLocFieldErrors] = useState<Record<string, string>>(
    {},
  );
  const [locError, setLocError] = useState<string | null>(null);
  const [locPending, setLocPending] = useState(false);

  // Per-location inline add contact state
  const [activeContactLocId, setActiveContactLocId] = useState<string | null>(
    null,
  );
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactFieldErrors, setContactFieldErrors] = useState<
    Record<string, string>
  >({});
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactPending, setContactPending] = useState(false);

  // Shared duplicate warning dialog state
  const [duplicateMatches, setDuplicateMatches] = useState<DuplicateMatchItem[]>(
    [],
  );
  const [duplicateRetry, setDuplicateRetry] =
    useState<DuplicateRetryAction | null>(null);

  const syncEditDraft = useCallback((nextCustomer: CustomerDetailDto) => {
    setEditName(nextCustomer.name);
    setEditEmail(nextCustomer.email);
    setEditPhone(nextCustomer.phone);
    setEditStatus(nextCustomer.status);
  }, []);

  useEffect(() => {
    document.title = customer
      ? `${customer.reference} – ${customer.name} | Service Request Management`
      : "Customer Detail | Service Request Management";
  }, [customer]);

  useEffect(() => {
    if (
      sessionStatus !== "authenticated" ||
      !user ||
      !canAccessCustomers(user.role)
    ) {
      return;
    }

    let cancelled = false;
    const fetchDetail = async () => {
      setLoading(true);
      setNotFound(false);
      setLoadError(null);
      try {
        const res = await apiFetch<{ customer: CustomerDetailDto }>(
          `/api/customers/${encodeURIComponent(customerId)}`,
          { method: "GET" },
        );
        if (!cancelled) {
          setCustomer(res.customer);
          syncEditDraft(res.customer);
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setLoadError(getSafeUserErrorMessage(err));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void fetchDetail();
    return () => {
      cancelled = true;
    };
  }, [sessionStatus, user, customerId, syncEditDraft]);

  const applyMutationError = (
    err: unknown,
    retryAction: DuplicateRetryAction,
    setFieldErrors: (errors: Record<string, string>) => void,
    setFormError: (message: string | null) => void,
  ) => {
    if (err instanceof ApiError && err.code === "DUPLICATE_WARNING") {
      const matches = extractDuplicateMatches(err);
      if (matches.length > 0) {
        setDuplicateRetry(retryAction);
        setDuplicateMatches(matches);
        return;
      }
    }

    setDuplicateMatches([]);
    setDuplicateRetry(null);
    const issues = extractFieldErrors(err);
    if (Object.keys(issues).length > 0) {
      setFieldErrors(issues);
    }
    setFormError(getSafeUserErrorMessage(err));
  };

  const submitEditPatch = async (
    payload: {
      name?: string;
      email?: string;
      phone?: string;
      status?: CustomerStatusValue;
    },
    allowDuplicate = false,
  ) => {
    setEditPending(true);
    setEditError(null);
    setEditFieldErrors({});
    try {
      const res = await apiFetch<{ customer: CustomerDetailDto }>(
        `/api/customers/${encodeURIComponent(customerId)}`,
        {
          method: "PATCH",
          body: allowDuplicate ? { ...payload, allowDuplicate: true } : payload,
        },
      );
      setCustomer((prev) => ({
        ...res.customer,
        _count: prev?._count,
      }));
      syncEditDraft(res.customer);
      setEditing(false);
      setDuplicateMatches([]);
      setDuplicateRetry(null);
    } catch (err) {
      applyMutationError(
        err,
        { kind: "editCustomer", payload },
        setEditFieldErrors,
        setEditError,
      );
    } finally {
      setEditPending(false);
    }
  };

  const handleEditSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!customer || editPending) return;

    const validation = validateCustomerForm({
      name: editName,
      email: editEmail,
      phone: editPhone,
    });
    if (Object.keys(validation).length > 0) {
      setEditFieldErrors(validation);
      return;
    }

    const patch = buildCustomerPatchPayload(
      {
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        status: customer.status,
      },
      {
        name: editName,
        email: editEmail,
        phone: editPhone,
        status: editStatus,
      },
    );

    if (Object.keys(patch).length === 0) {
      setEditing(false);
      return;
    }

    await submitEditPatch(patch);
  };

  const submitAddLocation = async (
    payload: {
      label: string;
      address: string;
      contacts?: Array<{ name: string; email?: string; phone?: string }>;
    },
    allowDuplicate = false,
  ) => {
    setLocPending(true);
    setLocError(null);
    setLocFieldErrors({});
    try {
      const res = await apiFetch<{ location: LocationDto }>(
        `/api/customers/${encodeURIComponent(customerId)}/locations`,
        {
          method: "POST",
          body: allowDuplicate ? { ...payload, allowDuplicate: true } : payload,
        },
      );
      setCustomer((prev) =>
        prev
          ? {
              ...prev,
              locations: [...prev.locations, res.location],
            }
          : prev,
      );
      setLocLabel("");
      setLocAddress("");
      setLocContacts([]);
      setDuplicateMatches([]);
      setDuplicateRetry(null);
    } catch (err) {
      applyMutationError(
        err,
        { kind: "addLocation", payload },
        setLocFieldErrors,
        setLocError,
      );
    } finally {
      setLocPending(false);
    }
  };

  const handleAddLocationSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!customer || customer.status === "INACTIVE" || locPending) return;

    const errors = validateLocationForm({
      label: locLabel,
      address: locAddress,
      contacts: locContacts,
    });
    if (Object.keys(errors).length > 0) {
      setLocFieldErrors(errors);
      return;
    }

    const contactsPayload = locContacts.map((c) => ({
      name: c.name.trim(),
      ...(c.email.trim() ? { email: c.email.trim() } : {}),
      ...(c.phone.trim() ? { phone: c.phone.trim() } : {}),
    }));

    await submitAddLocation({
      label: locLabel.trim(),
      address: locAddress.trim(),
      ...(contactsPayload.length > 0 ? { contacts: contactsPayload } : {}),
    });
  };

  const submitAddContact = async (
    locationId: string,
    payload: { name: string; email?: string; phone?: string },
    allowDuplicate = false,
  ) => {
    setContactPending(true);
    setContactError(null);
    setContactFieldErrors({});
    try {
      const res = await apiFetch<{ contact: ContactDto }>(
        `/api/customers/${encodeURIComponent(customerId)}/locations/${encodeURIComponent(locationId)}/contacts`,
        {
          method: "POST",
          body: allowDuplicate ? { ...payload, allowDuplicate: true } : payload,
        },
      );
      setCustomer((prev) =>
        prev
          ? {
              ...prev,
              locations: prev.locations.map((loc) =>
                loc.id === locationId
                  ? { ...loc, contacts: [...loc.contacts, res.contact] }
                  : loc,
              ),
            }
          : prev,
      );
      setActiveContactLocId(null);
      setContactName("");
      setContactEmail("");
      setContactPhone("");
      setDuplicateMatches([]);
      setDuplicateRetry(null);
    } catch (err) {
      applyMutationError(
        err,
        { kind: "addContact", locationId, payload },
        setContactFieldErrors,
        setContactError,
      );
    } finally {
      setContactPending(false);
    }
  };

  const handleAddContactSubmit = async (
    event: FormEvent<HTMLFormElement>,
    locationId: string,
  ) => {
    event.preventDefault();
    if (!customer || customer.status === "INACTIVE" || contactPending) return;

    const errors = validateContactFields({
      name: contactName,
      email: contactEmail,
      phone: contactPhone,
    });
    if (Object.keys(errors).length > 0) {
      setContactFieldErrors(errors);
      return;
    }

    await submitAddContact(locationId, {
      name: contactName.trim(),
      ...(contactEmail.trim() ? { email: contactEmail.trim() } : {}),
      ...(contactPhone.trim() ? { phone: contactPhone.trim() } : {}),
    });
  };

  const dialogPending = editPending || locPending || contactPending;
  const duplicateConfirmLabel =
    duplicateRetry?.kind === "editCustomer"
      ? "Save anyway"
      : duplicateRetry?.kind === "addLocation" ||
          duplicateRetry?.kind === "addContact"
        ? "Add anyway"
        : "Create anyway";

  const handleConfirmDuplicate = async () => {
    if (!duplicateRetry || dialogPending) return;
    if (duplicateRetry.kind === "editCustomer") {
      await submitEditPatch(duplicateRetry.payload, true);
    } else if (duplicateRetry.kind === "addLocation") {
      await submitAddLocation(duplicateRetry.payload, true);
    } else if (duplicateRetry.kind === "addContact") {
      await submitAddContact(
        duplicateRetry.locationId,
        duplicateRetry.payload,
        true,
      );
    }
  };

  if (loading) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading customer details...
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
        <h1 className="text-lg font-semibold text-slate-900">
          Customer not found
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          The requested customer record does not exist.
        </p>
        <div className="mt-4">
          <Link
            href="/customers"
            className="text-sm font-medium text-slate-900 underline underline-offset-4"
          >
            Back to Customers
          </Link>
        </div>
      </div>
    );
  }

  if (loadError || !customer) {
    return (
      <div className="space-y-4">
        <ErrorMessage
          message={loadError ?? "Unable to load customer details."}
        />
        <Link
          href="/customers"
          className="inline-block text-sm font-medium text-slate-900 underline underline-offset-4"
        >
          Back to Customers
        </Link>
      </div>
    );
  }

  const isInactive = customer.status === "INACTIVE";
  const hasEditChanges =
    Object.keys(
      buildCustomerPatchPayload(
        {
          name: customer.name,
          email: customer.email,
          phone: customer.phone,
          status: customer.status,
        },
        {
          name: editName,
          email: editEmail,
          phone: editPhone,
          status: editStatus,
        },
      ),
    ).length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded bg-slate-100 px-2.5 py-0.5 font-mono text-xs font-semibold text-slate-800">
              {customer.reference}
            </span>
            <StatusBadge status={customer.status} />
          </div>
          <h1 className="mt-2 text-2xl font-semibold text-slate-900">
            {customer.name}
          </h1>
        </div>
        <Link
          href="/customers"
          className="text-sm font-medium text-slate-700 underline underline-offset-4 hover:text-slate-900"
        >
          Back to Customers
        </Link>
      </div>

      {/* Customer profile & optional INTAKE edit */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            Customer Information
          </h2>
          {canEdit && !editing ? (
            <Button
              variant="secondary"
              onClick={() => {
                syncEditDraft(customer);
                setEditFieldErrors({});
                setEditError(null);
                setEditing(true);
              }}
            >
              Edit Customer
            </Button>
          ) : null}
        </div>

        {!editing ? (
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Email
              </dt>
              <dd className="mt-1 text-slate-900">{customer.email}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Phone
              </dt>
              <dd className="mt-1 text-slate-900">{customer.phone}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Status
              </dt>
              <dd className="mt-1">
                <StatusBadge status={customer.status} />
              </dd>
            </div>
          </dl>
        ) : (
          <form onSubmit={handleEditSubmit} noValidate className="mt-4 space-y-4">
            {editError ? <ErrorMessage message={editError} /> : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                id="edit-customer-name"
                label="Name"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                error={editFieldErrors.name}
                disabled={editPending}
              />

              <div>
                <label
                  htmlFor="edit-customer-status"
                  className="block text-sm font-medium text-slate-800"
                >
                  Status
                </label>
                <select
                  id="edit-customer-status"
                  value={editStatus}
                  disabled={editPending}
                  onChange={(e) =>
                    setEditStatus(e.target.value as CustomerStatusValue)
                  }
                  className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>

              <TextField
                id="edit-customer-email"
                label="Email"
                type="email"
                required
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                error={editFieldErrors.email}
                disabled={editPending}
              />

              <TextField
                id="edit-customer-phone"
                label="Phone"
                type="tel"
                required
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                error={editFieldErrors.phone}
                disabled={editPending}
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                disabled={editPending}
                onClick={() => {
                  syncEditDraft(customer);
                  setEditFieldErrors({});
                  setEditError(null);
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                pending={editPending}
                pendingText="Saving..."
                disabled={!hasEditChanges}
              >
                Save Changes
              </Button>
            </div>
          </form>
        )}
      </section>

      {canEdit && isInactive ? (
        <div
          role="status"
          className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          This customer is <strong>INACTIVE</strong>. Adding new locations or
          contacts is disabled until the customer is reactivated.
        </div>
      ) : null}

      {/* Locations & Contacts */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">
            Service Locations ({customer.locations.length})
          </h2>
        </div>

        {customer.locations.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
            No service locations added yet.
          </div>
        ) : (
          <div className="space-y-4">
            {customer.locations.map((loc) => {
              const isAddingHere = activeContactLocId === loc.id;
              return (
                <div
                  key={loc.id}
                  className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">
                        {loc.label}
                      </h3>
                      <p className="mt-0.5 text-sm text-slate-600">
                        {loc.address}
                      </p>
                    </div>
                    {canEdit && !isAddingHere ? (
                      <Button
                        variant="secondary"
                        disabled={isInactive}
                        title={
                          isInactive
                            ? "Reactivate the customer to add contacts."
                            : undefined
                        }
                        onClick={() => {
                          setActiveContactLocId(loc.id);
                          setContactName("");
                          setContactEmail("");
                          setContactPhone("");
                          setContactFieldErrors({});
                          setContactError(null);
                        }}
                      >
                        Add Contact
                      </Button>
                    ) : null}
                  </div>

                  <div className="mt-4 border-t border-slate-100 pt-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Contacts ({loc.contacts.length})
                    </h4>
                    {loc.contacts.length === 0 ? (
                      <p className="mt-2 text-sm text-slate-500">
                        No contacts recorded for this location.
                      </p>
                    ) : (
                      <ul className="mt-2 divide-y divide-slate-100 text-sm">
                        {loc.contacts.map((c) => (
                          <li
                            key={c.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                          >
                            <span className="font-medium text-slate-900">
                              {c.name}
                            </span>
                            <div className="flex flex-wrap gap-4 text-slate-600">
                              {c.email ? <span>{c.email}</span> : null}
                              {c.phone ? <span>{c.phone}</span> : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {canEdit && isAddingHere ? (
                    <form
                      onSubmit={(e) => void handleAddContactSubmit(e, loc.id)}
                      noValidate
                      className="mt-4 space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4"
                    >
                      <h4 className="text-sm font-semibold text-slate-900">
                        Add Contact to {loc.label}
                      </h4>
                      {contactError ? (
                        <ErrorMessage message={contactError} />
                      ) : null}
                      <div className="grid gap-3 sm:grid-cols-3">
                        <TextField
                          id={`contact-name-${loc.id}`}
                          label="Name"
                          required
                          value={contactName}
                          onChange={(e) => setContactName(e.target.value)}
                          error={contactFieldErrors.name}
                          disabled={contactPending || isInactive}
                        />
                        <TextField
                          id={`contact-email-${loc.id}`}
                          label="Email"
                          type="email"
                          value={contactEmail}
                          onChange={(e) => setContactEmail(e.target.value)}
                          error={contactFieldErrors.email}
                          disabled={contactPending || isInactive}
                        />
                        <TextField
                          id={`contact-phone-${loc.id}`}
                          label="Phone"
                          type="tel"
                          value={contactPhone}
                          onChange={(e) => setContactPhone(e.target.value)}
                          error={contactFieldErrors.phone}
                          disabled={contactPending || isInactive}
                        />
                      </div>
                      <p className="text-xs text-slate-500">
                        A contact requires a name and at least an email or phone
                        number.
                      </p>
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="secondary"
                          disabled={contactPending}
                          onClick={() => {
                            setActiveContactLocId(null);
                            setContactFieldErrors({});
                            setContactError(null);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          pending={contactPending}
                          pendingText="Adding..."
                          disabled={isInactive}
                        >
                          Save Contact
                        </Button>
                      </div>
                    </form>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* INTAKE Add Location */}
      {canEdit ? (
        <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">
            Add Service Location
          </h2>
          {isInactive ? (
            <p className="mt-2 text-sm text-slate-600">
              Location creation is disabled while this customer is INACTIVE.
            </p>
          ) : null}

          <form
            onSubmit={handleAddLocationSubmit}
            noValidate
            className="mt-4 space-y-4"
          >
            {locError ? <ErrorMessage message={locError} /> : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                id="location-label"
                label="Location Label"
                required
                value={locLabel}
                onChange={(e) => setLocLabel(e.target.value)}
                error={locFieldErrors.label}
                disabled={locPending || isInactive}
                placeholder="e.g. Colombo Depot"
              />
              <TextField
                id="location-address"
                label="Address"
                required
                value={locAddress}
                onChange={(e) => setLocAddress(e.target.value)}
                error={locFieldErrors.address}
                disabled={locPending || isInactive}
                placeholder="42 Marine Drive, Colombo 03"
              />
            </div>

            <div className="space-y-3 border-t border-slate-100 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-slate-800">
                  Initial Contacts (optional)
                </span>
                <Button
                  variant="secondary"
                  disabled={locPending || isInactive || locContacts.length >= 20}
                  onClick={() =>
                    setLocContacts((prev) => [
                      ...prev,
                      { name: "", email: "", phone: "" },
                    ])
                  }
                >
                  + Add Contact Row
                </Button>
              </div>

              {locContacts.map((row, idx) => (
                <div
                  key={idx}
                  className="grid gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 sm:grid-cols-4"
                >
                  <TextField
                    id={`loc-contact-name-${idx}`}
                    label="Contact Name"
                    required
                    value={row.name}
                    onChange={(e) =>
                      setLocContacts((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, name: e.target.value } : item,
                        ),
                      )
                    }
                    error={locFieldErrors[`contacts.${idx}.name`]}
                    disabled={locPending || isInactive}
                  />
                  <TextField
                    id={`loc-contact-email-${idx}`}
                    label="Email"
                    type="email"
                    value={row.email}
                    onChange={(e) =>
                      setLocContacts((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, email: e.target.value } : item,
                        ),
                      )
                    }
                    error={locFieldErrors[`contacts.${idx}.email`]}
                    disabled={locPending || isInactive}
                  />
                  <TextField
                    id={`loc-contact-phone-${idx}`}
                    label="Phone"
                    type="tel"
                    value={row.phone}
                    onChange={(e) =>
                      setLocContacts((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, phone: e.target.value } : item,
                        ),
                      )
                    }
                    error={locFieldErrors[`contacts.${idx}.phone`]}
                    disabled={locPending || isInactive}
                  />
                  <div className="flex items-end">
                    <Button
                      variant="ghost"
                      disabled={locPending || isInactive}
                      onClick={() =>
                        setLocContacts((prev) =>
                          prev.filter((_, i) => i !== idx),
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                pending={locPending}
                pendingText="Adding..."
                disabled={isInactive}
              >
                Add Location
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      <DuplicateWarningDialog
        open={duplicateMatches.length > 0 && duplicateRetry !== null}
        matches={duplicateMatches}
        confirmLabel={duplicateConfirmLabel}
        pending={dialogPending}
        onConfirm={() => {
          void handleConfirmDuplicate();
        }}
        onCancel={() => {
          if (!dialogPending) {
            setDuplicateMatches([]);
            setDuplicateRetry(null);
          }
        }}
      />
    </div>
  );
}
