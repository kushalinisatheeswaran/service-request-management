"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { DuplicateWarningDialog } from "@/components/ui/duplicate-warning-dialog";
import { ErrorMessage } from "@/components/ui/error-message";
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
  validateCustomerForm,
  type CustomerDetailDto,
} from "@/lib/customer-validation";

interface CustomerCreatePayload {
  name: string;
  email: string;
  phone: string;
  allowDuplicate?: boolean;
}

function NewCustomerForm() {
  const router = useRouter();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const [duplicateMatches, setDuplicateMatches] = useState<DuplicateMatchItem[]>(
    [],
  );
  const [pendingPayload, setPendingPayload] =
    useState<CustomerCreatePayload | null>(null);

  useEffect(() => {
    document.title = "New Customer | Service Request Management";
  }, []);

  const submitPayload = async (payload: CustomerCreatePayload) => {
    setPending(true);
    setFormError(null);
    setFieldErrors({});
    try {
      const result = await apiFetch<{ customer: CustomerDetailDto }>(
        "/api/customers",
        {
          method: "POST",
          body: payload,
        },
      );
      setDuplicateMatches([]);
      setPendingPayload(null);
      router.push(`/customers/${result.customer.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "DUPLICATE_WARNING") {
        const matches = extractDuplicateMatches(err);
        if (matches.length > 0) {
          setPendingPayload({
            name: payload.name,
            email: payload.email,
            phone: payload.phone,
          });
          setDuplicateMatches(matches);
          return;
        }
      }

      setDuplicateMatches([]);
      setPendingPayload(null);

      const apiFields = extractFieldErrors(err);
      if (Object.keys(apiFields).length > 0) {
        setFieldErrors(apiFields);
      }
      setFormError(getSafeUserErrorMessage(err));
    } finally {
      setPending(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;

    const errors = validateCustomerForm({ name, email, phone });
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError(null);
      return;
    }

    await submitPayload({
      name: name.trim(),
      email: email.trim(),
      phone: phone.trim(),
    });
  };

  const handleConfirmDuplicate = async () => {
    if (!pendingPayload || pending) return;
    await submitPayload({
      ...pendingPayload,
      allowDuplicate: true,
    });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">New Customer</h1>
          <p className="mt-1 text-sm text-slate-600">
            Create a customer profile. Locations and contacts can be added on the
            customer detail page.
          </p>
        </div>
        <Link
          href="/customers"
          className="text-sm font-medium text-slate-700 underline underline-offset-4 hover:text-slate-900"
        >
          Back to Customers
        </Link>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-xs">
        {formError ? (
          <div className="mb-4">
            <ErrorMessage message={formError} />
          </div>
        ) : null}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <TextField
            id="customer-name"
            label="Name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={fieldErrors.name}
            disabled={pending}
            placeholder="e.g. Lanka Cold Storage Ltd"
          />

          <TextField
            id="customer-email"
            label="Email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldErrors.email}
            disabled={pending}
            placeholder="ops@company.example"
          />

          <TextField
            id="customer-phone"
            label="Phone"
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            error={fieldErrors.phone}
            disabled={pending}
            hint="Supports local numbers (e.g. 077 123 4567) or E.164 international format."
            placeholder="077-123-4567"
          />

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <Link
              href="/customers"
              className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Cancel
            </Link>
            <Button
              type="submit"
              pending={pending}
              pendingText="Creating..."
            >
              Create Customer
            </Button>
          </div>
        </form>
      </div>

      <DuplicateWarningDialog
        open={duplicateMatches.length > 0 && pendingPayload !== null}
        matches={duplicateMatches}
        confirmLabel="Create anyway"
        pending={pending}
        onConfirm={() => {
          void handleConfirmDuplicate();
        }}
        onCancel={() => {
          if (!pending) {
            setDuplicateMatches([]);
            setPendingPayload(null);
          }
        }}
      />
    </div>
  );
}

export default function NewCustomerPage() {
  return (
    <AppShell allowedRoles={["INTAKE"]}>
      <NewCustomerForm />
    </AppShell>
  );
}
