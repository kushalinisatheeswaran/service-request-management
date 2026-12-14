"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDemoClock } from "@/components/demo-clock-provider";
import { useSession } from "@/components/session-provider";
import { Button } from "@/components/ui/button";
import { ErrorMessage } from "@/components/ui/error-message";
import { Pagination } from "@/components/ui/pagination";
import {
  PriorityBadge,
  RequestStatusBadge,
  SlaBadge,
} from "@/components/ui/request-badges";
import { StatusCountsBar } from "@/components/ui/status-counts-bar";
import { apiFetch, getSafeUserErrorMessage } from "@/lib/api-client";
import { canAccessRequests, canCreateRequest } from "@/lib/auth-routing";
import {
  buildRequestQueueQueryParams,
  formatRequestDisplayTitle,
  formatUtcTimestamp,
  REQUEST_PRIORITY_OPTIONS,
  REQUEST_STATUS_LABELS,
  REQUEST_STATUS_ORDER,
  type PaginatedRequestsDto,
  type RequestPriorityValue,
  type RequestStatusValue,
  type TechnicianOptionDto,
} from "@/lib/request-helpers";

const PAGE_SIZE = 20;

interface RequestQueueViewProps {
  mode: "queue" | "my-work";
}

export function RequestQueueView({ mode }: RequestQueueViewProps) {
  const router = useRouter();
  const { user, status: sessionStatus } = useSession();
  const { clockRevision } = useDemoClock();

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<
    "" | RequestPriorityValue
  >("");
  const [statusFilter, setStatusFilter] = useState<"" | RequestStatusValue>("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [assignedStaffId, setAssignedStaffId] = useState("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<PaginatedRequestsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [technicians, setTechnicians] = useState<TechnicianOptionDto[]>([]);
  const [techError, setTechError] = useState<string | null>(null);

  const queueAbortRef = useRef<AbortController | null>(null);

  const isRoleAllowedForMode =
    sessionStatus === "authenticated" &&
    user !== null &&
    (mode === "queue"
      ? canAccessRequests(user.role)
      : user.role === "TECHNICIAN");

  const isCoordinatorQueue =
    mode === "queue" && isRoleAllowedForMode && user?.role === "COORDINATOR";

  useEffect(() => {
    document.title =
      mode === "my-work"
        ? "My Work | Service Request Management"
        : "Service Requests | Service Request Management";
  }, [mode]);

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

  // Coordinator-only technician picker options; INTAKE and TECHNICIAN never call /api/users.
  useEffect(() => {
    if (!isCoordinatorQueue) {
      return;
    }

    const controller = new AbortController();
    let active = true;

    void apiFetch<{ items: TechnicianOptionDto[] }>(
      "/api/users?role=TECHNICIAN",
      {
        method: "GET",
        signal: controller.signal,
      },
    )
      .then((res) => {
        if (active && !controller.signal.aborted) {
          setTechnicians(res.items);
          setTechError(null);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (active && !controller.signal.aborted) {
          setTechError(getSafeUserErrorMessage(err));
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [isCoordinatorQueue]);

  const loadRequests = useCallback(async () => {
    if (!isRoleAllowedForMode) {
      return;
    }

    queueAbortRef.current?.abort();
    const controller = new AbortController();
    queueAbortRef.current = controller;

    setLoading(true);
    setError(null);

    const params = buildRequestQueueQueryParams({
      q: debouncedQuery,
      priority: priorityFilter,
      status: statusFilter,
      overdueOnly,
      assignedStaffId: isCoordinatorQueue ? assignedStaffId : undefined,
      page,
      pageSize: PAGE_SIZE,
    });

    try {
      const result = await apiFetch<PaginatedRequestsDto>(
        `/api/requests?${params.toString()}`,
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
  }, [
    isRoleAllowedForMode,
    isCoordinatorQueue,
    debouncedQuery,
    priorityFilter,
    statusFilter,
    overdueOnly,
    assignedStaffId,
    page,
  ]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void loadRequests();
      }
    });
    return () => {
      active = false;
      queueAbortRef.current?.abort();
    };
  }, [loadRequests]);

  useEffect(() => {
    if (clockRevision === 0) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void loadRequests();
      }
    });
    return () => {
      active = false;
    };
  }, [clockRevision, loadRequests]);

  const handlePriorityChange = (next: "" | RequestPriorityValue) => {
    setPriorityFilter(next);
    setPage(1);
  };

  const handleStatusChange = (next: "" | RequestStatusValue) => {
    setStatusFilter(next);
    setPage(1);
  };

  const handleOverdueChange = (nextOverdue: boolean) => {
    setOverdueOnly(nextOverdue);
    setPage(1);
  };

  const handleAssigneeChange = (nextStaffId: string) => {
    setAssignedStaffId(nextStaffId);
    setPage(1);
  };

  const handleClearFilters = () => {
    setSearchInput("");
    setDebouncedQuery("");
    setPriorityFilter("");
    setStatusFilter("");
    setOverdueOnly(false);
    setAssignedStaffId("");
    setPage(1);
  };

  const hasActiveFilters = Boolean(
    debouncedQuery ||
      priorityFilter ||
      statusFilter ||
      overdueOnly ||
      (isCoordinatorQueue && assignedStaffId),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {mode === "my-work" ? "My Work" : "Service Requests"}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {mode === "my-work"
              ? "Assigned field-service requests ordered by SLA due time (UTC)."
              : "Triage, track SLAs, and monitor open and completed service requests (all timestamps in UTC)."}
          </p>
        </div>

        {mode === "queue" && user && canCreateRequest(user.role) ? (
          <Link
            href="/requests/new"
            className="inline-flex items-center justify-center rounded-md bg-slate-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
          >
            New request
          </Link>
        ) : null}
      </div>

      <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div
          className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${
            isCoordinatorQueue ? "lg:grid-cols-5" : "lg:grid-cols-4"
          }`}
        >
          <div className="sm:col-span-2 lg:col-span-1">
            <label
              htmlFor="request-search"
              className="block text-sm font-medium text-slate-800"
            >
              Search
            </label>
            <input
              id="request-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Reference, title, customer, site"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
            />
          </div>

          <div>
            <label
              htmlFor="request-priority"
              className="block text-sm font-medium text-slate-800"
            >
              Priority
            </label>
            <select
              id="request-priority"
              value={priorityFilter}
              onChange={(e) =>
                handlePriorityChange(e.target.value as "" | RequestPriorityValue)
              }
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
            >
              <option value="">All priorities</option>
              {REQUEST_PRIORITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="request-status"
              className="block text-sm font-medium text-slate-800"
            >
              Status
            </label>
            <select
              id="request-status"
              value={statusFilter}
              onChange={(e) =>
                handleStatusChange(e.target.value as "" | RequestStatusValue)
              }
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
            >
              <option value="">All statuses</option>
              {REQUEST_STATUS_ORDER.map((statusValue) => (
                <option key={statusValue} value={statusValue}>
                  {REQUEST_STATUS_LABELS[statusValue]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="request-overdue"
              className="block text-sm font-medium text-slate-800"
            >
              SLA filter
            </label>
            <select
              id="request-overdue"
              value={overdueOnly ? "true" : "all"}
              onChange={(e) => handleOverdueChange(e.target.value === "true")}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
            >
              <option value="all">All</option>
              <option value="true">Overdue only</option>
            </select>
          </div>

          {isCoordinatorQueue ? (
            <div>
              <label
                htmlFor="request-assignee"
                className="block text-sm font-medium text-slate-800"
              >
                Assigned technician
              </label>
              <select
                id="request-assignee"
                value={assignedStaffId}
                onChange={(e) => handleAssigneeChange(e.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
              >
                <option value="">All technicians</option>
                {technicians.map((tech) => (
                  <option key={tech.id} value={tech.id}>
                    {tech.name}
                  </option>
                ))}
              </select>
              {techError ? (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {techError}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <StatusCountsBar
            statusCounts={data?.statusCounts ?? null}
            selectedStatus={statusFilter}
            onSelectStatus={handleStatusChange}
            disabled={loading}
          />
          {hasActiveFilters ? (
            <Button
              variant="ghost"
              disabled={loading}
              onClick={handleClearFilters}
            >
              Clear filters
            </Button>
          ) : null}
        </div>

        {error ? (
          <div className="space-y-3">
            <ErrorMessage message={error} onDismiss={() => setError(null)} />
            <div>
              <Button variant="secondary" onClick={() => void loadRequests()}>
                Retry
              </Button>
            </div>
          </div>
        ) : null}

        {loading && !data ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-3 py-12 text-sm text-slate-500"
          >
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900" />
            <span>Loading requests...</span>
          </div>
        ) : null}

        {!loading && !error && data && data.items.length === 0 ? (
          <div className="rounded-md border border-dashed border-slate-200 px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-900">
              No requests found
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {hasActiveFilters
                ? "No requests matched your current search or filters."
                : mode === "my-work"
                  ? "No service requests are currently assigned to you."
                  : "No service requests have been created yet."}
            </p>
          </div>
        ) : null}

        {data && data.items.length > 0 ? (
          <div>
            {loading ? (
              <p className="mb-2 text-xs text-slate-500" role="status">
                Updating queue...
              </p>
            ) : null}
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th scope="col" className="px-3 py-2.5">
                      Reference
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Customer
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Location
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Priority
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Assigned technician
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Due (UTC)
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Status
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      SLA
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {data.items.map((item) => (
                    <tr
                      key={item.id}
                      onClick={(e) => {
                        if (
                          (e.target as HTMLElement).closest("a, button") !== null
                        ) {
                          return;
                        }
                        router.push(`/requests/${item.id}`);
                      }}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-3 py-3 font-medium">
                        <Link
                          href={`/requests/${item.id}`}
                          className="font-mono text-xs font-semibold text-slate-900 underline decoration-slate-300 underline-offset-4 hover:decoration-slate-900"
                        >
                          {item.reference}
                        </Link>
                        <p className="mt-0.5 max-w-xs truncate text-xs font-normal text-slate-600">
                          {formatRequestDisplayTitle(item.title)}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-slate-800">
                        <p className="font-medium text-slate-900">
                          {item.customer.name}
                        </p>
                        <p className="font-mono text-xs text-slate-500">
                          {item.customer.reference}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        {item.location.label}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <PriorityBadge priority={item.priority} />
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        {item.assignedStaff ? (
                          item.assignedStaff.name
                        ) : (
                          <span className="text-slate-400">Unassigned</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-slate-700">
                        {formatUtcTimestamp(item.dueAt)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <RequestStatusBadge status={item.status} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <SlaBadge
                          slaState={item.slaState}
                          resolvedLate={item.resolvedLate}
                        />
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
