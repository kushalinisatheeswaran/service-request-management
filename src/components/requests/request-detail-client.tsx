"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useDemoClock } from "@/components/demo-clock-provider";
import { useSession } from "@/components/session-provider";
import { Button } from "@/components/ui/button";
import { ErrorMessage } from "@/components/ui/error-message";
import {
  PriorityBadge,
  RequestStatusBadge,
  SlaBadge,
} from "@/components/ui/request-badges";
import { RequestActionPanels } from "@/components/requests/request-action-panels";
import { RequestTimeline } from "@/components/requests/request-timeline";
import { apiFetch } from "@/lib/api-client";
import {
  canViewCustomerLink,
  computeIsoWithOffsetMs,
  formatRequestDisplayTitle,
  formatUtcTimestamp,
  mapRequestActionError,
  REQUEST_CATEGORY_LABELS,
  type RequestCategory,
  type RequestDetailDto,
} from "@/lib/request-helpers";

interface RequestDetailClientProps {
  requestId: string;
}

export function RequestDetailClient({ requestId }: RequestDetailClientProps) {
  const { user, status: sessionStatus } = useSession();
  const {
    enabled: demoClockEnabled,
    clockRevision,
    pending: demoClockPending,
    freezeAt,
  } = useDemoClock();

  const [request, setRequest] = useState<RequestDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const isAuthenticated = sessionStatus === "authenticated" && user !== null;
  const backHref = user?.role === "TECHNICIAN" ? "/my-work" : "/requests";
  const backLabel =
    user?.role === "TECHNICIAN" ? "Back to My Work" : "Back to Requests";

  const fetchRequest = useCallback(async () => {
    if (!isAuthenticated) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setNotFound(false);
    setLoadError(null);

    try {
      const res = await apiFetch<{ request: RequestDetailDto }>(
        `/api/requests/${requestId}`,
        {
          method: "GET",
          signal: controller.signal,
        },
      );
      if (!controller.signal.aborted) {
        setRequest(res.request);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (!controller.signal.aborted) {
        const mapped = mapRequestActionError(err);
        if (mapped.isNotFound) {
          setNotFound(true);
        } else {
          setLoadError(mapped.message);
        }
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [isAuthenticated, requestId]);

  useEffect(() => {
    if (request) {
      document.title = `${request.reference} | Service Request Management`;
    } else {
      document.title = "Request Detail | Service Request Management";
    }
  }, [request]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void fetchRequest();
      }
    });
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, [fetchRequest]);

  useEffect(() => {
    if (clockRevision === 0) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void fetchRequest();
      }
    });
    return () => {
      active = false;
    };
  }, [clockRevision, fetchRequest]);

  const handleActionStart = useCallback(() => {
    setActionSuccess(null);
  }, []);

  const handleActionSuccess = useCallback(
    async (message: string) => {
      await fetchRequest();
      setActionSuccess(message);
    },
    [fetchRequest],
  );

  const handleVersionConflict = useCallback(async () => {
    setActionSuccess(null);
    await fetchRequest();
  }, [fetchRequest]);

  if (loading && !request) {
    return (
      <div className="space-y-4">
        <Link
          href={backHref}
          className="text-sm font-medium text-slate-700 hover:text-slate-900"
        >
          ← {backLabel}
        </Link>
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-xs"
        >
          Loading service request...
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-xl space-y-4 rounded-lg border border-slate-200 bg-white p-8 text-center shadow-xs">
        <h1 className="text-xl font-semibold text-slate-900">
          Request not found
        </h1>
        <p className="text-sm text-slate-600">
          The service request could not be found or is not accessible with your
          account.
        </p>
        <div>
          <Link
            href={backHref}
            className="inline-flex items-center justify-center rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800"
          >
            {backLabel}
          </Link>
        </div>
      </div>
    );
  }

  if (loadError && !request) {
    return (
      <div className="space-y-4">
        <Link
          href={backHref}
          className="text-sm font-medium text-slate-700 hover:text-slate-900"
        >
          ← {backLabel}
        </Link>
        <ErrorMessage message={loadError} />
      </div>
    );
  }

  if (!request || !user) {
    return null;
  }

  const categoryLabel =
    REQUEST_CATEGORY_LABELS[request.category as RequestCategory] ??
    request.category;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            href={backHref}
            className="text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            ← {backLabel}
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="font-mono text-2xl font-semibold tracking-tight text-slate-900">
              {request.reference}
            </h1>
            <RequestStatusBadge status={request.status} />
            <PriorityBadge priority={request.priority} />
            <SlaBadge
              slaState={request.slaState}
              resolvedLate={request.resolvedLate}
            />
          </div>
          <p className="mt-1 text-base font-medium text-slate-800">
            {formatRequestDisplayTitle(request.title)}
          </p>
        </div>

        {demoClockEnabled ? (
          <div
            aria-label="Demo SLA clock quick jumps"
            className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs"
          >
            <span className="font-medium text-amber-950">Jump clock to:</span>
            <Button
              type="button"
              variant="secondary"
              disabled={demoClockPending}
              onClick={() => {
                const target = computeIsoWithOffsetMs(request.dueAt, -1000);
                if (target) void freezeAt(target);
              }}
            >
              Before Deadline
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={demoClockPending}
              onClick={() => {
                const target = computeIsoWithOffsetMs(request.dueAt, 0);
                if (target) void freezeAt(target);
              }}
            >
              At due time
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={demoClockPending}
              onClick={() => {
                const target = computeIsoWithOffsetMs(request.dueAt, 1000);
                if (target) void freezeAt(target);
              }}
            >
              After Deadline
            </Button>
          </div>
        ) : null}
      </div>

      {actionSuccess ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          {actionSuccess}
        </div>
      ) : null}

      {loadError ? <ErrorMessage message={loadError} /> : null}

      {/* Details Card */}
      <section
        aria-labelledby="request-details-heading"
        className="rounded-lg border border-slate-200 bg-white p-6 shadow-xs"
      >
        <h2
          id="request-details-heading"
          className="text-base font-semibold text-slate-900"
        >
          Request Details
        </h2>

        <dl className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Customer
            </dt>
            <dd className="mt-1 font-medium text-slate-900">
              {canViewCustomerLink(user.role) ? (
                <Link
                  href={`/customers/${request.customer.id}`}
                  className="underline decoration-slate-300 underline-offset-4 hover:decoration-slate-900"
                >
                  {request.customer.name} ({request.customer.reference})
                </Link>
              ) : (
                <span>
                  {request.customer.name} ({request.customer.reference})
                </span>
              )}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Location
            </dt>
            <dd className="mt-1 text-slate-900">
              <p className="font-medium">{request.location.label}</p>
              <p className="text-xs text-slate-600">{request.location.address}</p>
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Category
            </dt>
            <dd className="mt-1 text-slate-900">{categoryLabel}</dd>
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Assigned Technician
            </dt>
            <dd className="mt-1 text-slate-900">
              {request.assignedStaff ? (
                request.assignedStaff.name
              ) : (
                <span className="text-slate-400">Unassigned</span>
              )}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Created (UTC)
            </dt>
            <dd className="mt-1 font-mono text-xs text-slate-900">
              {formatUtcTimestamp(request.createdAt)}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Due (UTC)
            </dt>
            <dd className="mt-1 font-mono text-xs text-slate-900">
              {formatUtcTimestamp(request.dueAt)}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Triaged (UTC)
            </dt>
            <dd className="mt-1 font-mono text-xs text-slate-900">
              {formatUtcTimestamp(request.triagedAt)}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Assigned (UTC)
            </dt>
            <dd className="mt-1 font-mono text-xs text-slate-900">
              {formatUtcTimestamp(request.assignedAt)}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Resolved (UTC)
            </dt>
            <dd className="mt-1 font-mono text-xs text-slate-900">
              {formatUtcTimestamp(request.resolvedAt)}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Closed (UTC)
            </dt>
            <dd className="mt-1 font-mono text-xs text-slate-900">
              {formatUtcTimestamp(request.closedAt)}
            </dd>
          </div>
        </dl>

        <div className="mt-5 border-t border-slate-200 pt-4">
          <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Description
          </h3>
          <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-slate-800">
            {request.description}
          </p>
        </div>

        {request.resolutionNotes ? (
          <div className="mt-5 rounded-md border border-emerald-200 bg-emerald-50/50 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
              Resolution Notes
            </h3>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-slate-900">
              {request.resolutionNotes}
            </p>
          </div>
        ) : null}
      </section>

      <RequestActionPanels
        request={request}
        userRole={user.role}
        userId={user.id}
        onActionStart={handleActionStart}
        onSuccess={handleActionSuccess}
        onVersionConflict={handleVersionConflict}
      />

      <RequestTimeline
        events={request.events}
        locationLabels={{
          ...(request.locationLabels ?? {}),
          [request.location.id]: request.location.label,
        }}
      />
    </div>
  );
}
