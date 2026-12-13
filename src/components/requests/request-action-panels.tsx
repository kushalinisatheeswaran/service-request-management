"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { UserRole } from "@/lib/api-client";
import type { LocationDto } from "@/lib/customer-validation";
import { apiFetch, getSafeUserErrorMessage } from "@/lib/api-client";
import {
  buildRequestEditPatchPayload,
  DESCRIPTION_MAX_LENGTH,
  getAvailableActions,
  mapRequestActionError,
  PROGRESS_NOTE_MAX_LENGTH,
  REQUEST_CATEGORIES,
  REQUEST_CATEGORY_LABELS,
  REQUEST_PRIORITY_OPTIONS,
  RESOLUTION_NOTES_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  validateProgressNote,
  validateRequestEditForm,
  validateResolutionNotes,
  type RequestDetailDto,
  type RequestEditFormInput,
  type TechnicianOptionDto,
} from "@/lib/request-helpers";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorMessage } from "@/components/ui/error-message";
import { TextField } from "@/components/ui/text-field";

interface RequestActionPanelsProps {
  request: RequestDetailDto;
  userRole: UserRole;
  userId: string;
  onActionStart: () => void;
  onSuccess: (successMessage: string) => Promise<void>;
  onVersionConflict: (message: string) => Promise<void>;
}

export function RequestActionPanels({
  request,
  userRole,
  userId,
  onActionStart,
  onSuccess,
  onVersionConflict,
}: RequestActionPanelsProps) {
  const actions = getAvailableActions(userRole, userId, request);
  const hasAnyAction =
    actions.triage ||
    actions.edit ||
    actions.assign ||
    actions.reassign ||
    actions.addProgressNote ||
    actions.resolve ||
    actions.close;

  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Triage & Close confirm dialogs
  const [triageConfirmOpen, setTriageConfirmOpen] = useState(false);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);

  // Intake Edit state (preserved across VERSION_CONFLICT)
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState<RequestEditFormInput>(() => ({
    locationId: request.location.id,
    category: request.category,
    priority: request.priority,
    title: request.title,
    description: request.description,
  }));
  const [editFieldErrors, setEditFieldErrors] = useState<Record<string, string>>(
    {},
  );
  const [locations, setLocations] = useState<LocationDto[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [locationsError, setLocationsError] = useState<string | null>(null);
  const locationsAbortRef = useRef<AbortController | null>(null);

  // Coordinator Assign / Reassign state (only COORDINATOR loads technicians)
  const [technicians, setTechnicians] = useState<TechnicianOptionDto[]>([]);
  const [techsLoading, setTechsLoading] = useState(false);
  const [techsError, setTechsError] = useState<string | null>(null);
  const [selectedTechId, setSelectedTechId] = useState("");

  // Technician Progress Note & Resolve state (preserved across VERSION_CONFLICT)
  const [progressNote, setProgressNote] = useState("");
  const [progressNoteError, setProgressNoteError] = useState<string | null>(
    null,
  );
  const [resolutionNotes, setResolutionNotes] = useState("");
  const [resolutionNotesError, setResolutionNotesError] = useState<string | null>(
    null,
  );
  const [resolveConfirmOpen, setResolveConfirmOpen] = useState(false);

  const isBusy = pendingAction !== null;

  useEffect(() => {
    return () => {
      locationsAbortRef.current?.abort();
    };
  }, []);

  const canAssignOrReassign = actions.assign || actions.reassign;

  useEffect(() => {
    if (!canAssignOrReassign) {
      return;
    }

    const controller = new AbortController();
    let active = true;

    void Promise.resolve().then(() => {
      if (!active || controller.signal.aborted) return;
      setTechsLoading(true);
      setTechsError(null);
      return apiFetch<{ items: TechnicianOptionDto[] }>(
        "/api/users?role=TECHNICIAN",
        {
          method: "GET",
          signal: controller.signal,
        },
      )
        .then((res) => {
          if (active && !controller.signal.aborted) {
            setTechnicians(res.items);
          }
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === "AbortError") {
            return;
          }
          if (active && !controller.signal.aborted) {
            setTechsError(getSafeUserErrorMessage(err));
          }
        })
        .finally(() => {
          if (active && !controller.signal.aborted) {
            setTechsLoading(false);
          }
        });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [canAssignOrReassign]);

  const loadLocations = useCallback(async (customerId: string) => {
    locationsAbortRef.current?.abort();
    const controller = new AbortController();
    locationsAbortRef.current = controller;

    setLocationsLoading(true);
    setLocationsError(null);

    try {
      const res = await apiFetch<{ items: LocationDto[] }>(
        `/api/customers/${customerId}/locations`,
        {
          method: "GET",
          signal: controller.signal,
        },
      );
      if (!controller.signal.aborted) {
        setLocations(res.items);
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

  const handleOpenEdit = () => {
    setActionError(null);
    setEditFieldErrors({});
    setEditForm({
      locationId: request.location.id,
      category: request.category,
      priority: request.priority,
      title: request.title,
      description: request.description,
    });
    setEditOpen(true);
    void loadLocations(request.customer.id);
  };

  const handleActionFailure = async (
    err: unknown,
    source: "triage" | "edit" | "assign" | "note" | "resolve" | "close",
  ) => {
    const mapped = mapRequestActionError(err);
    setActionError(mapped.message);
    if (source === "edit" && Object.keys(mapped.fieldErrors).length > 0) {
      setEditFieldErrors(mapped.fieldErrors);
    } else if (source === "note" && mapped.fieldErrors.note) {
      setProgressNoteError(mapped.fieldErrors.note);
    } else if (source === "resolve" && mapped.fieldErrors.resolutionNotes) {
      setResolutionNotesError(mapped.fieldErrors.resolutionNotes);
    }
    if (mapped.isVersionConflict) {
      await onVersionConflict(mapped.message);
    }
  };

  const handleConfirmTriage = async () => {
    onActionStart();
    setActionError(null);
    setPendingAction("triage");
    try {
      await apiFetch<{ request: RequestDetailDto }>(
        `/api/requests/${request.id}/status`,
        {
          method: "PATCH",
          body: {
            status: "TRIAGED",
            expectedVersion: request.version,
          },
        },
      );
      setTriageConfirmOpen(false);
      await onSuccess("Request triaged.");
    } catch (err) {
      setTriageConfirmOpen(false);
      await handleActionFailure(err, "triage");
    } finally {
      setPendingAction(null);
    }
  };

  const handleSubmitEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onActionStart();
    setActionError(null);

    const validationErrors = validateRequestEditForm(editForm);
    if (Object.keys(validationErrors).length > 0) {
      setEditFieldErrors(validationErrors);
      return;
    }

    const { hasChanges, payload } = buildRequestEditPatchPayload(
      request,
      editForm,
      request.version,
    );
    if (!hasChanges) {
      setEditFieldErrors({});
      setEditOpen(false);
      await onSuccess("No changes were made.");
      return;
    }

    setEditFieldErrors({});
    setPendingAction("edit");
    try {
      await apiFetch<{ request: RequestDetailDto }>(
        `/api/requests/${request.id}`,
        {
          method: "PATCH",
          body: payload,
        },
      );
      setEditOpen(false);
      await onSuccess("Request details updated.");
    } catch (err) {
      await handleActionFailure(err, "edit");
    } finally {
      setPendingAction(null);
    }
  };

  const eligibleTechnicians = actions.reassign
    ? technicians.filter((t) => t.id !== request.assignedStaff?.id)
    : technicians;

  const effectiveSelectedTechId = eligibleTechnicians.some(
    (t) => t.id === selectedTechId,
  )
    ? selectedTechId
    : "";

  const handleSubmitAssign = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onActionStart();
    if (!effectiveSelectedTechId) {
      setActionError("Select an eligible technician first.");
      return;
    }

    setActionError(null);
    setPendingAction("assign");
    const wasReassign = actions.reassign;
    try {
      await apiFetch<{ request: RequestDetailDto }>(
        `/api/requests/${request.id}/status`,
        {
          method: "PATCH",
          body: {
            status: "ASSIGNED",
            assignedStaffId: effectiveSelectedTechId,
            expectedVersion: request.version,
          },
        },
      );
      setSelectedTechId("");
      await onSuccess(
        wasReassign ? "Technician reassigned." : "Technician assigned.",
      );
    } catch (err) {
      await handleActionFailure(err, "assign");
    } finally {
      setPendingAction(null);
    }
  };

  const handleSubmitProgressNote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onActionStart();
    setActionError(null);
    const noteErr = validateProgressNote(progressNote);
    if (noteErr) {
      setProgressNoteError(noteErr);
      return;
    }

    setProgressNoteError(null);
    setPendingAction("note");
    try {
      await apiFetch<{ request: RequestDetailDto }>(
        `/api/requests/${request.id}/progress-notes`,
        {
          method: "POST",
          body: {
            note: progressNote.trim(),
            expectedVersion: request.version,
          },
        },
      );
      setProgressNote("");
      await onSuccess("Progress note added.");
    } catch (err) {
      await handleActionFailure(err, "note");
    } finally {
      setPendingAction(null);
    }
  };

  const handleOpenResolveConfirm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onActionStart();
    setActionError(null);
    const notesErr = validateResolutionNotes(resolutionNotes);
    if (notesErr) {
      setResolutionNotesError(notesErr);
      return;
    }
    setResolutionNotesError(null);
    setResolveConfirmOpen(true);
  };

  const handleConfirmResolve = async () => {
    onActionStart();
    setActionError(null);
    setPendingAction("resolve");
    try {
      await apiFetch<{ request: RequestDetailDto }>(
        `/api/requests/${request.id}/status`,
        {
          method: "PATCH",
          body: {
            status: "RESOLVED",
            resolutionNotes: resolutionNotes.trim(),
            expectedVersion: request.version,
          },
        },
      );
      setResolveConfirmOpen(false);
      setResolutionNotes("");
      await onSuccess("Request resolved.");
    } catch (err) {
      setResolveConfirmOpen(false);
      await handleActionFailure(err, "resolve");
    } finally {
      setPendingAction(null);
    }
  };

  const handleConfirmClose = async () => {
    onActionStart();
    setActionError(null);
    setPendingAction("close");
    try {
      await apiFetch<{ request: RequestDetailDto }>(
        `/api/requests/${request.id}/status`,
        {
          method: "PATCH",
          body: {
            status: "CLOSED",
            expectedVersion: request.version,
          },
        },
      );
      setCloseConfirmOpen(false);
      await onSuccess("Request closed.");
    } catch (err) {
      setCloseConfirmOpen(false);
      await handleActionFailure(err, "close");
    } finally {
      setPendingAction(null);
    }
  };

  if (!hasAnyAction && !actionError) {
    return null;
  }

  return (
    <section
      aria-labelledby="request-actions-heading"
      className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="request-actions-heading"
          className="text-base font-semibold text-slate-900"
        >
          Actions
        </h2>
        <span className="font-mono text-xs text-slate-500">
          Version {request.version}
        </span>
      </div>

      {actionError ? <ErrorMessage message={actionError} /> : null}

      {/* INTAKE quick buttons (Triage + Edit toggle) */}
      {actions.triage || actions.edit ? (
        <div className="flex flex-wrap items-center gap-3">
          {actions.triage ? (
            <Button
              type="button"
              disabled={isBusy}
              onClick={() => {
                setActionError(null);
                setTriageConfirmOpen(true);
              }}
            >
              Triage request
            </Button>
          ) : null}

          {actions.edit ? (
            <Button
              type="button"
              variant="secondary"
              disabled={isBusy}
              onClick={() => {
                if (editOpen) {
                  setEditOpen(false);
                } else {
                  handleOpenEdit();
                }
              }}
            >
              {editOpen ? "Cancel edit" : "Edit request"}
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* INTAKE Edit form */}
      {actions.edit && editOpen ? (
        <form
          onSubmit={handleSubmitEdit}
          noValidate
          className="space-y-4 rounded-md border border-slate-200 bg-slate-50 p-4"
        >
          <p className="text-xs text-slate-600">
            Customer cannot be changed. Changing priority recalculates the due
            time from the original creation time.
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="edit-location"
                className="block text-sm font-medium text-slate-700"
              >
                Location
              </label>
              <select
                id="edit-location"
                value={editForm.locationId}
                disabled={isBusy || locationsLoading}
                onChange={(e) => {
                  const value = e.target.value;
                  setEditForm((prev) => ({ ...prev, locationId: value }));
                  setEditFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next.locationId;
                    return next;
                  });
                }}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300 disabled:bg-slate-100"
              >
                {locations.length === 0 ? (
                  <option value={request.location.id}>
                    {request.location.label} — {request.location.address}
                  </option>
                ) : (
                  locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.label} — {loc.address}
                    </option>
                  ))
                )}
              </select>
              {locationsError ? (
                <p className="mt-1 text-xs text-red-600">{locationsError}</p>
              ) : null}
              {editFieldErrors.locationId ? (
                <p className="mt-1 text-xs text-red-600">
                  {editFieldErrors.locationId}
                </p>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="edit-category"
                className="block text-sm font-medium text-slate-700"
              >
                Category
              </label>
              <select
                id="edit-category"
                value={editForm.category}
                disabled={isBusy}
                onChange={(e) =>
                  setEditForm((prev) => ({ ...prev, category: e.target.value }))
                }
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300"
              >
                {REQUEST_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {REQUEST_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
              {editFieldErrors.category ? (
                <p className="mt-1 text-xs text-red-600">
                  {editFieldErrors.category}
                </p>
              ) : null}
            </div>
          </div>

          <div>
            <label
              htmlFor="edit-priority"
              className="block text-sm font-medium text-slate-700"
            >
              Priority
            </label>
            <select
              id="edit-priority"
              value={editForm.priority}
              disabled={isBusy}
              onChange={(e) =>
                setEditForm((prev) => ({ ...prev, priority: e.target.value }))
              }
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300 sm:max-w-xs"
            >
              {REQUEST_PRIORITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {editFieldErrors.priority ? (
              <p className="mt-1 text-xs text-red-600">
                {editFieldErrors.priority}
              </p>
            ) : null}
          </div>

          <TextField
            id="edit-title"
            label="Title"
            required
            maxLength={TITLE_MAX_LENGTH}
            value={editForm.title}
            disabled={isBusy}
            error={editFieldErrors.title}
            onChange={(e) => {
              const value = e.target.value;
              setEditForm((prev) => ({ ...prev, title: value }));
              setEditFieldErrors((prev) => {
                const next = { ...prev };
                delete next.title;
                return next;
              });
            }}
          />

          <div>
            <label
              htmlFor="edit-description"
              className="block text-sm font-medium text-slate-700"
            >
              Description
            </label>
            <textarea
              id="edit-description"
              rows={4}
              maxLength={DESCRIPTION_MAX_LENGTH}
              value={editForm.description}
              disabled={isBusy}
              onChange={(e) => {
                const value = e.target.value;
                setEditForm((prev) => ({ ...prev, description: value }));
                setEditFieldErrors((prev) => {
                  const next = { ...prev };
                  delete next.description;
                  return next;
                });
              }}
              aria-invalid={Boolean(editFieldErrors.description)}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300 disabled:bg-slate-100"
            />
            {editFieldErrors.description ? (
              <p className="mt-1 text-xs text-red-600">
                {editFieldErrors.description}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              pending={pendingAction === "edit"}
              pendingText="Saving..."
              disabled={isBusy}
            >
              Save changes
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={isBusy}
              onClick={() => setEditOpen(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {/* COORDINATOR Assign / Reassign */}
      {canAssignOrReassign ? (
        <form
          onSubmit={handleSubmitAssign}
          className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4"
        >
          <h3 className="text-sm font-semibold text-slate-900">
            {actions.reassign ? "Reassign Technician" : "Assign Technician"}
          </h3>
          {techsError ? <ErrorMessage message={techsError} /> : null}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label
                htmlFor="assign-technician-select"
                className="block text-sm font-medium text-slate-700"
              >
                Technician
              </label>
              <select
                id="assign-technician-select"
                value={effectiveSelectedTechId}
                disabled={isBusy || techsLoading}
                onChange={(e) => {
                  setSelectedTechId(e.target.value);
                  setActionError(null);
                }}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300 disabled:bg-slate-100"
              >
                <option value="">
                  {techsLoading
                    ? "Loading active technicians..."
                    : eligibleTechnicians.length === 0
                      ? "No other active technicians available"
                      : "Select a technician"}
                </option>
                {eligibleTechnicians.map((tech) => (
                  <option key={tech.id} value={tech.id}>
                    {tech.name}
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="submit"
              pending={pendingAction === "assign"}
              pendingText={actions.reassign ? "Reassigning..." : "Assigning..."}
              disabled={isBusy || !effectiveSelectedTechId}
            >
              {actions.reassign ? "Reassign" : "Assign"}
            </Button>
          </div>
        </form>
      ) : null}

      {/* COORDINATOR Close */}
      {actions.close ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setActionError(null);
              setCloseConfirmOpen(true);
            }}
          >
            Close request
          </Button>
        </div>
      ) : null}

      {/* TECHNICIAN (assignee) Add Progress Note */}
      {actions.addProgressNote ? (
        <form
          onSubmit={handleSubmitProgressNote}
          noValidate
          className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="progress-note-input"
              className="text-sm font-semibold text-slate-900"
            >
              Add Progress Note
            </label>
            <span className="text-xs text-slate-500">
              {progressNote.trim().length} / {PROGRESS_NOTE_MAX_LENGTH}
            </span>
          </div>
          <textarea
            id="progress-note-input"
            rows={3}
            maxLength={PROGRESS_NOTE_MAX_LENGTH}
            value={progressNote}
            disabled={isBusy}
            placeholder="Describe inspection findings or work completed..."
            onChange={(e) => {
              setProgressNote(e.target.value);
              if (progressNoteError) setProgressNoteError(null);
            }}
            aria-invalid={Boolean(progressNoteError)}
            className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300 disabled:bg-slate-100"
          />
          {progressNoteError ? (
            <p className="text-xs text-red-600">{progressNoteError}</p>
          ) : null}
          <div>
            <Button
              type="submit"
              variant="secondary"
              pending={pendingAction === "note"}
              pendingText="Adding note..."
              disabled={isBusy}
            >
              Add note
            </Button>
          </div>
        </form>
      ) : null}

      {/* TECHNICIAN (assignee) Resolve */}
      {actions.resolve ? (
        <form
          onSubmit={handleOpenResolveConfirm}
          noValidate
          className="space-y-3 rounded-md border border-emerald-200 bg-emerald-50/40 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="resolution-notes-input"
              className="text-sm font-semibold text-slate-900"
            >
              Resolve Request (Resolution Notes Required)
            </label>
            <span className="text-xs text-slate-500">
              {resolutionNotes.trim().length} / {RESOLUTION_NOTES_MAX_LENGTH}
            </span>
          </div>
          <textarea
            id="resolution-notes-input"
            rows={3}
            maxLength={RESOLUTION_NOTES_MAX_LENGTH}
            value={resolutionNotes}
            disabled={isBusy}
            placeholder="Summarize the fix and verification steps before resolving..."
            onChange={(e) => {
              setResolutionNotes(e.target.value);
              if (resolutionNotesError) setResolutionNotesError(null);
            }}
            aria-invalid={Boolean(resolutionNotesError)}
            className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300 disabled:bg-slate-100"
          />
          {resolutionNotesError ? (
            <p className="text-xs text-red-600">{resolutionNotesError}</p>
          ) : null}
          <div>
            <Button type="submit" disabled={isBusy}>
              Resolve request
            </Button>
          </div>
        </form>
      ) : null}

      <ConfirmDialog
        open={triageConfirmOpen}
        title="Triage Service Request"
        confirmLabel="Confirm triage"
        pending={pendingAction === "triage"}
        onConfirm={() => void handleConfirmTriage()}
        onCancel={() => setTriageConfirmOpen(false)}
      >
        <p>
          Mark <span className="font-mono font-semibold">{request.reference}</span>{" "}
          as <strong>TRIAGED</strong> so a coordinator can assign a technician?
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={resolveConfirmOpen}
        title="Resolve Service Request"
        confirmLabel="Confirm resolution"
        pending={pendingAction === "resolve"}
        onConfirm={() => void handleConfirmResolve()}
        onCancel={() => setResolveConfirmOpen(false)}
      >
        <p>
          Resolve <span className="font-mono font-semibold">{request.reference}</span>{" "}
          with the entered resolution notes?
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={closeConfirmOpen}
        title="Close Service Request"
        confirmLabel="Confirm close"
        pending={pendingAction === "close"}
        onConfirm={() => void handleConfirmClose()}
        onCancel={() => setCloseConfirmOpen(false)}
      >
        <p>
          Close resolved request{" "}
          <span className="font-mono font-semibold">{request.reference}</span>?
          Closed requests cannot be transitioned further.
        </p>
      </ConfirmDialog>
    </section>
  );
}
