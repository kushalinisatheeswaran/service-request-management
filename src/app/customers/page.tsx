"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { useSession } from "@/components/session-provider";
import { ErrorMessage } from "@/components/ui/error-message";
import { Pagination } from "@/components/ui/pagination";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  apiFetch,
  getSafeUserErrorMessage,
} from "@/lib/api-client";
import {
  canAccessCustomers,
  canManageCustomers,
} from "@/lib/auth-routing";
import type {
  CustomerStatusValue,
  PaginatedCustomersDto,
} from "@/lib/customer-validation";

const PAGE_SIZE = 20;

function CustomersListContent() {
  const { user, status: sessionStatus } = useSession();

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | CustomerStatusValue>("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<PaginatedCustomersDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    document.title = "Customers | Service Request Management";
  }, []);

  useEffect(() => {
    const next = searchInput.trim();
    if (next === debouncedQuery) {
      return;
    }

    const timer = window.setTimeout(() => {
      setDebouncedQuery(next);
      setPage(1);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedQuery]);

  const loadCustomers = useCallback(async () => {
    if (
      sessionStatus !== "authenticated" ||
      !user ||
      !canAccessCustomers(user.role)
    ) {
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setError(null);

    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(PAGE_SIZE),
    });
    if (debouncedQuery) {
      params.set("q", debouncedQuery);
    }
    if (statusFilter) {
      params.set("status", statusFilter);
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
        setData(result);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (!controller.signal.aborted) {
        setError(getSafeUserErrorMessage(err));
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [sessionStatus, user, page, debouncedQuery, statusFilter]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void loadCustomers();
      }
    });
    return () => {
      active = false;
      abortControllerRef.current?.abort();
    };
  }, [loadCustomers]);

  const handleStatusFilterChange = (next: "" | CustomerStatusValue) => {
    setStatusFilter(next);
    setPage(1);
  };

  const canCreate = canManageCustomers(user?.role);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Customers</h1>
          <p className="mt-1 text-sm text-slate-600">
            Search and view customer profiles, statuses, and service locations.
          </p>
        </div>
        {canCreate ? (
          <Link
            href="/customers/new"
            className="inline-flex items-center justify-center rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800"
          >
            New Customer
          </Link>
        ) : null}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label
              htmlFor="customer-search"
              className="block text-sm font-medium text-slate-800"
            >
              Search
            </label>
            <input
              id="customer-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by reference, name, email, or phone..."
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
            />
          </div>

          <div>
            <label
              htmlFor="customer-status-filter"
              className="block text-sm font-medium text-slate-800"
            >
              Status
            </label>
            <select
              id="customer-status-filter"
              value={statusFilter}
              onChange={(e) =>
                handleStatusFilterChange(
                  e.target.value as "" | CustomerStatusValue,
                )
              }
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
            >
              <option value="">All statuses</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="INACTIVE">INACTIVE</option>
            </select>
          </div>
        </div>
      </div>

      {error ? <ErrorMessage message={error} /> : null}

      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs">
        {loading && !data ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Loading customers...
          </div>
        ) : data && data.items.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-slate-900">
              No customers found
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {debouncedQuery || statusFilter
                ? "Try clearing or adjusting your search and status filters."
                : "No customers have been created yet."}
            </p>
          </div>
        ) : data ? (
          <div className="p-4 sm:p-6">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead>
                  <tr className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-3 pr-4">Reference</th>
                    <th className="py-3 pr-4">Name</th>
                    <th className="py-3 pr-4">Email</th>
                    <th className="py-3 pr-4">Phone</th>
                    <th className="py-3 pr-4">Status</th>
                    <th className="py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((customer) => (
                    <tr key={customer.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap py-3 pr-4 font-mono text-xs font-medium text-slate-700">
                        {customer.reference}
                      </td>
                      <td className="py-3 pr-4 font-medium text-slate-900">
                        {customer.name}
                      </td>
                      <td className="py-3 pr-4 text-slate-700">
                        {customer.email}
                      </td>
                      <td className="whitespace-nowrap py-3 pr-4 text-slate-700">
                        {customer.phone}
                      </td>
                      <td className="whitespace-nowrap py-3 pr-4">
                        <StatusBadge status={customer.status} />
                      </td>
                      <td className="whitespace-nowrap py-3 text-right">
                        <Link
                          href={`/customers/${customer.id}`}
                          className="font-medium text-slate-900 underline underline-offset-4 hover:text-slate-700"
                        >
                          View
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4">
              <Pagination
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                totalPages={data.totalPages}
                disabled={loading}
                onPageChange={setPage}
              />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function CustomersPage() {
  return (
    <AppShell allowedRoles={["INTAKE", "COORDINATOR"]}>
      <CustomersListContent />
    </AppShell>
  );
}
