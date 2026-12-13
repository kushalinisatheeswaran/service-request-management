"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { useSession } from "@/components/session-provider";
import { Button } from "@/components/ui/button";
import { ErrorMessage } from "@/components/ui/error-message";
import { PriorityBadge, SlaBadge } from "@/components/ui/request-badges";
import { TextField } from "@/components/ui/text-field";
import {
  ApiError,
  apiFetch,
  apiFetchWithMeta,
  extractFieldErrors,
  getSafeUserErrorMessage,
  isIdempotencyKeyReusedError,
  isIdempotentReplayed,
} from "@/lib/api-client";
import type {
  CustomerListItemDto,
  LocationDto,
  PaginatedCustomersDto,
} from "@/lib/customer-validation";
import {
  DESCRIPTION_MAX_LENGTH,
  formatUtcTimestamp,
  REQUEST_CATEGORIES,
  REQUEST_CATEGORY_LABELS,
  REQUEST_PRIORITY_OPTIONS,
  TITLE_MAX_LENGTH,
  validateNewRequestForm,
  type CreatedRequestDto,
  type RequestCategory,
  type RequestPriorityValue,
} from "@/lib/request-helpers";

const CUSTOMER_SEARCH_PAGE_SIZE = 10;

interface CreationOutcome {
  request: CreatedRequestDto;
  replayed: boolean;
}

function NewRequestFormContent() {
  const { user, status: sessionStatus } = useSession();

  const [clientRequestId, setClientRequestId] = useState<string>(() =>
    crypto.randomUUID(),
  );

  // Customer picker state
  const [customerSearch, setCustomerSearch] = useState("");
  const [debouncedCustomerSearch, setDebouncedCustomerSearch] = useState("");
  const [customers, setCustomers] = useState<CustomerListItemDto[]>([]);
  const [customersLoading, setCustomersLoading] = useState(true);
  const [customersError, setCustomersError] = useState<string | null>(null);
  const [selectedCustomer, setSelectedCustomer] =
    useState<CustomerListItemDto | null>(null);

  // Locations state (loaded ONLY after a customer is chosen)
  const [locations, setLocations] = useState<LocationDto[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [locationsError, setLocationsError] = useState<string | null>(null);
  const [locationId, setLocationId] = useState("");

  // Request fields
  const [category, setCategory] = useState<RequestCategory>("GENERAL");
  const [priority, setPriority] = useState<RequestPriorityValue>("NORMAL");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

  // Submission & idempotency feedback
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [networkUnknownError, setNetworkUnknownError] = useState(false);
  const [idempotencyKeyReused, setIdempotencyKeyReused] = useState(false);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<CreationOutcome | null>(null);

  const customerAbortRef = useRef<AbortController | null>(null);
  const locationAbortRef = useRef<AbortController | null>(null);

  const isAuthorizedIntake =
    sessionStatus === "authenticated" && user?.role === "INTAKE";

  useEffect(() => {
    document.title = "New Service Request | Service Request Management";
  }, []);

  useEffect(() => {
    const next = customerSearch.trim();
    if (next === debouncedCustomerSearch) {
      return;
    }

    const timer = window.setTimeout(() => {
      setDebouncedCustomerSearch(next);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [customerSearch, debouncedCustomerSearch]);

  const loadActiveCustomers = useCallback(async () => {
    if (!isAuthorizedIntake) {
      return;
    }

    customerAbortRef.current?.abort();
    const controller = new AbortController();
    customerAbortRef.current = controller;

    setCustomersLoading(true);
    setCustomersError(null);

    const params = new URLSearchParams({
      status: "ACTIVE",
      page: "1",
      pageSize: String(CUSTOMER_SEARCH_PAGE_SIZE),
    });
    if (debouncedCustomerSearch) {
      params.set("q", debouncedCustomerSearch);
    }

    try {
      const result = await apiFetch<PaginatedCustomersDto>(
        `/api/customers?${params.toString()}`,
        {
          method: "GET",
          signal: controller.signal,
        },
      );
      if (!controller.signal.aborted) {
        setCustomers(result.items);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (!controller.signal.aborted) {
        setCustomersError(getSafeUserErrorMessage(err));
      }
    } finally {
      if (!controller.signal.aborted) {
        setCustomersLoading(false);
      }
    }
  }, [isAuthorizedIntake, debouncedCustomerSearch]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void loadActiveCustomers();
      }
    });
    return () => {
      active = false;
      customerAbortRef.current?.abort();
    };
  }, [loadActiveCustomers]);

  const loadLocationsForCustomer = useCallback(async (customerId: string) => {
    locationAbortRef.current?.abort();
    const controller = new AbortController();
    locationAbortRef.current = controller;

    setLocations([]);
    setLocationId("");
    setLocationsError(null);
    setLocationsLoading(true);

    try {
      const result = await apiFetch<{ items: LocationDto[] }>(
        `/api/customers/${customerId}/locations`,
        {
          method: "GET",
          signal: controller.signal,
        },
      );
      if (!controller.signal.aborted) {
        setLocations(result.items);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (!controller.signal.aborted) {
        setLocationsError(getSafeUserErrorMessage(err));
      }
    } finally {
      if (!controller.signal.aborted) {
        setLocationsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      locationAbortRef.current?.abort();
    };
  }, []);

  const handleSelectCustomer = (customer: CustomerListItemDto) => {
    setSelectedCustomer(customer);
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.customerId;
      delete next.locationId;
      return next;
    });
    void loadLocationsForCustomer(customer.id);
  };

  const handleClearSelectedCustomer = () => {
    locationAbortRef.current?.abort();
    setSelectedCustomer(null);
    setLocations([]);
    setLocationId("");
    setLocationsLoading(false);
    setLocationsError(null);
  };

  const resetForNewRequest = () => {
    locationAbortRef.current?.abort();
    setClientRequestId(crypto.randomUUID());
    setSelectedCustomer(null);
    setLocations([]);
    setLocationId("");
    setLocationsLoading(false);
    setLocationsError(null);
    setCategory("GENERAL");
    setPriority("NORMAL");
    setTitle("");
    setDescription("");
    setFieldErrors({});
    setFormError(null);
    setNetworkUnknownError(false);
    setIdempotencyKeyReused(false);
    setOutcome(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || outcome) return;

    setFormError(null);
    setNetworkUnknownError(false);
    setIdempotencyKeyReused(false);

    const validationErrors = validateNewRequestForm({
      customerId: selectedCustomer?.id ?? "",
      locationId,
      category,
      priority,
      title,
      description,
    });
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    setFieldErrors({});
    setPending(true);
    try {
      const { headers, data } = await apiFetchWithMeta<{
        request: CreatedRequestDto;
      }>("/api/requests", {
        method: "POST",
        body: {
          clientRequestId,
          customerId: selectedCustomer!.id,
          locationId,
          category,
          priority,
          title: title.trim(),
          description: description.trim(),
        },
      });

      setOutcome({
        request: data.request,
        replayed: isIdempotentReplayed(headers),
      });
    } catch (err) {
      if (isIdempotencyKeyReusedError(err)) {
        setIdempotencyKeyReused(true);
        setFormError(
          "This submission key was already used to create an earlier request, and the form fields changed before confirmation. Start a new request to generate a fresh submission key.",
        );
        return;
      }

      if (err instanceof ApiError) {
        const apiFields = extractFieldErrors(err);
        if (Object.keys(apiFields).length > 0) {
          setFieldErrors(apiFields);
        }
        setFormError(getSafeUserErrorMessage(err));
        return;
      }

      setNetworkUnknownError(true);
      setFormError(
        "The network request failed before the server confirmed whether the request was created. You can safely retry submitting with this form—your submission key is preserved so retrying cannot create a duplicate.",
      );
    } finally {
      setPending(false);
    }
  };

  if (outcome) {
    const { request: created, replayed } = outcome;
    return (
      <div className="mx-auto max-w-2xl space-y-6">
        <div
          role="status"
          aria-live="polite"
          className="space-y-4 rounded-lg border border-emerald-200 bg-white p-6 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                {replayed
                  ? "This request was already created"
                  : "Service request created"}
              </p>
              <h1 className="mt-1 font-mono text-2xl font-semibold text-slate-900">
                {created.reference}
              </h1>
            </div>
            <div className="flex items-center gap-2">
              <PriorityBadge priority={created.priority} />
              <SlaBadge
                slaState={created.slaState}
                resolvedLate={created.resolvedLate}
              />
            </div>
          </div>

          {replayed ? (
            <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
              Your previous attempt had already persisted this request. No
              duplicate record was created.
            </p>
          ) : null}

          <dl className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium text-slate-500">Customer</dt>
              <dd className="mt-0.5 font-medium text-slate-900">
                {created.customer.name} ({created.customer.reference})
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Location</dt>
              <dd className="mt-0.5 text-slate-800">{created.location.label}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Due (UTC)</dt>
              <dd className="mt-0.5 font-mono text-slate-900">
                {formatUtcTimestamp(created.dueAt)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Title</dt>
              <dd className="mt-0.5 text-slate-800">{created.title}</dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
            <Link
              href={`/requests/${created.id}`}
              className="inline-flex items-center justify-center rounded-md bg-slate-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800"
            >
              View request
            </Link>
            <Button variant="secondary" onClick={resetForNewRequest}>
              Create another request
            </Button>
            <Link
              href="/requests"
              className="text-sm font-medium text-slate-700 hover:text-slate-900"
            >
              Back to Requests
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            New Service Request
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Select an active customer and location, set priority, and describe
            the issue.
          </p>
        </div>
        <Link
          href="/requests"
          className="text-sm font-medium text-slate-700 hover:text-slate-900"
        >
          Back to Requests
        </Link>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="space-y-6 rounded-lg border border-slate-200 bg-white p-6 shadow-xs"
      >
        {formError ? (
          <div className="space-y-2">
            <ErrorMessage
              title={
                networkUnknownError
                  ? "Submission outcome unknown"
                  : idempotencyKeyReused
                    ? "Submission key already used"
                    : undefined
              }
              message={formError}
            />
            {idempotencyKeyReused ? (
              <div>
                <Button variant="secondary" onClick={resetForNewRequest}>
                  Start a new request
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Customer picker */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="customer-picker-search"
              className="block text-sm font-medium text-slate-800"
            >
              Customer (Active only)
              <span className="ml-0.5 text-red-600">*</span>
            </label>
            {selectedCustomer ? (
              <button
                type="button"
                disabled={pending}
                onClick={handleClearSelectedCustomer}
                className="text-xs font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900 disabled:opacity-50"
              >
                Change customer
              </button>
            ) : null}
          </div>

          {selectedCustomer ? (
            <div className="flex items-center justify-between rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-sm">
              <div>
                <span className="font-medium text-slate-900">
                  {selectedCustomer.name}
                </span>
                <span className="ml-2 font-mono text-xs text-slate-500">
                  {selectedCustomer.reference}
                </span>
              </div>
              <span className="text-xs text-slate-600">
                {selectedCustomer.email}
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              <input
                id="customer-picker-search"
                type="search"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                disabled={pending}
                placeholder="Search active customers by name, reference, email, or phone..."
                className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
              />

              {customersError ? (
                <p role="alert" className="text-xs font-medium text-red-600">
                  {customersError}
                </p>
              ) : null}

              <div className="max-h-48 overflow-y-auto rounded-md border border-slate-200 divide-y divide-slate-100">
                {customersLoading ? (
                  <p className="px-3 py-2 text-xs text-slate-500" role="status">
                    Searching active customers...
                  </p>
                ) : customers.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-slate-500">
                    No matching active customers found.
                  </p>
                ) : (
                  customers.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleSelectCustomer(c)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-sm transition-colors hover:bg-slate-50 focus-visible:bg-slate-100 focus-visible:outline-none"
                    >
                      <span>
                        <span className="font-medium text-slate-900">
                          {c.name}
                        </span>
                        <span className="ml-2 font-mono text-xs text-slate-500">
                          {c.reference}
                        </span>
                      </span>
                      <span className="text-xs text-slate-500">{c.phone}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {fieldErrors.customerId ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {fieldErrors.customerId}
            </p>
          ) : null}
        </div>

        {/* Service location (loaded only after customer is chosen) */}
        <div className="space-y-1">
          <label
            htmlFor="request-location"
            className="block text-sm font-medium text-slate-800"
          >
            Service location<span className="ml-0.5 text-red-600">*</span>
          </label>
          <select
            id="request-location"
            value={locationId}
            disabled={!selectedCustomer || locationsLoading || pending}
            aria-invalid={fieldErrors.locationId ? true : undefined}
            onChange={(e) => {
              setLocationId(e.target.value);
              setFieldErrors((prev) => {
                const next = { ...prev };
                delete next.locationId;
                return next;
              });
            }}
            className={`block w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-xs outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 ${
              fieldErrors.locationId
                ? "border-red-500 bg-red-50/30 focus:border-red-600 focus:ring-red-200"
                : "border-slate-300 bg-white focus:border-slate-900 focus:ring-slate-200"
            }`}
          >
            {!selectedCustomer ? (
              <option value="">Select a customer first</option>
            ) : locationsLoading ? (
              <option value="">Loading locations...</option>
            ) : locations.length === 0 ? (
              <option value="">No locations found for this customer</option>
            ) : (
              <>
                <option value="">Select a service location...</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.label} — {loc.address}
                  </option>
                ))}
              </>
            )}
          </select>
          {locationsError ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {locationsError}
            </p>
          ) : null}
          {fieldErrors.locationId ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {fieldErrors.locationId}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label
              htmlFor="request-category"
              className="block text-sm font-medium text-slate-800"
            >
              Category<span className="ml-0.5 text-red-600">*</span>
            </label>
            <select
              id="request-category"
              value={category}
              disabled={pending}
              aria-invalid={fieldErrors.category ? true : undefined}
              onChange={(e) => setCategory(e.target.value as RequestCategory)}
              className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200 disabled:bg-slate-100"
            >
              {REQUEST_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {REQUEST_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
            {fieldErrors.category ? (
              <p role="alert" className="text-xs font-medium text-red-600">
                {fieldErrors.category}
              </p>
            ) : null}
          </div>

          <div className="space-y-1">
            <label
              htmlFor="request-priority"
              className="block text-sm font-medium text-slate-800"
            >
              Priority (SLA)<span className="ml-0.5 text-red-600">*</span>
            </label>
            <select
              id="request-priority"
              value={priority}
              disabled={pending}
              aria-invalid={fieldErrors.priority ? true : undefined}
              onChange={(e) =>
                setPriority(e.target.value as RequestPriorityValue)
              }
              className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200 disabled:bg-slate-100"
            >
              {REQUEST_PRIORITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500">
              Urgent 4h, Normal 24h, Low 72h (computed in UTC by server clock)
            </p>
            {fieldErrors.priority ? (
              <p role="alert" className="text-xs font-medium text-red-600">
                {fieldErrors.priority}
              </p>
            ) : null}
          </div>
        </div>

        <TextField
          id="request-title"
          label="Title"
          required
          disabled={pending}
          maxLength={TITLE_MAX_LENGTH}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          error={fieldErrors.title}
          hint={`Summary up to ${TITLE_MAX_LENGTH} characters`}
        />

        <div className="space-y-1">
          <label
            htmlFor="request-description"
            className="block text-sm font-medium text-slate-800"
          >
            Description<span className="ml-0.5 text-red-600">*</span>
          </label>
          <textarea
            id="request-description"
            required
            disabled={pending}
            rows={4}
            maxLength={DESCRIPTION_MAX_LENGTH}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            aria-invalid={fieldErrors.description ? true : undefined}
            aria-describedby={
              fieldErrors.description
                ? "request-description-error"
                : "request-description-hint"
            }
            placeholder="Describe the reported fault, symptoms, and access details..."
            className={`block w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-xs outline-none transition-colors placeholder:text-slate-400 focus:ring-2 ${
              fieldErrors.description
                ? "border-red-500 bg-red-50/30 focus:border-red-600 focus:ring-red-200"
                : "border-slate-300 bg-white focus:border-slate-900 focus:ring-slate-200"
            } disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500`}
          />
          {fieldErrors.description ? (
            <p
              id="request-description-error"
              role="alert"
              className="text-xs font-medium text-red-600"
            >
              {fieldErrors.description}
            </p>
          ) : (
            <p id="request-description-hint" className="text-xs text-slate-500">
              Up to {DESCRIPTION_MAX_LENGTH} characters
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <p className="font-mono text-xs text-slate-400">
            Submission key: {clientRequestId.slice(0, 8)}…
          </p>
          <Button
            type="submit"
            pending={pending}
            pendingText="Submitting request..."
          >
            Create request
          </Button>
        </div>
      </form>
    </div>
  );
}

export default function NewRequestPage() {
  return (
    <AppShell allowedRoles={["INTAKE"]}>
      <NewRequestFormContent />
    </AppShell>
  );
}
