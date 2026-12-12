"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "@/components/session-provider";
import { Button } from "@/components/ui/button";
import { ErrorMessage } from "@/components/ui/error-message";
import { TextField } from "@/components/ui/text-field";
import {
  apiFetch,
  getSafeUserErrorMessage,
  type SessionUser,
} from "@/lib/api-client";
import { resolvePostLoginPath } from "@/lib/auth-routing";
import { validateLoginForm } from "@/lib/customer-validation";

function LoginFormInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, status, refreshSession } = useSession();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const nextParam = searchParams.get("next");

  useEffect(() => {
    document.title = "Sign In | Service Request Management";
  }, []);

  useEffect(() => {
    if (status === "authenticated" && user) {
      router.replace(resolvePostLoginPath(user.role, nextParam));
    }
  }, [status, user, nextParam, router]);

  if (status === "loading" || (status === "authenticated" && user)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div
          role="status"
          className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600 shadow-xs"
        >
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900" />
          <span>Checking session...</span>
        </div>
      </div>
    );
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);

    const validationErrors = validateLoginForm({ email, password });
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    setFieldErrors({});
    setPending(true);
    try {
      const data = await apiFetch<{ user: SessionUser }>("/api/auth/login", {
        method: "POST",
        body: { email: email.trim(), password },
        redirectOn401: false,
      });

      const refreshedUser = (await refreshSession()) ?? data.user;
      router.replace(resolvePostLoginPath(refreshedUser.role, nextParam));
    } catch (err) {
      setFormError(getSafeUserErrorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
        <div className="mb-6">
          <h1 className="text-xl font-semibold text-slate-900">Sign in</h1>
          <p className="mt-1 text-sm text-slate-600">
            Customer and Service Request Management
          </p>
        </div>

        {formError ? (
          <div className="mb-4">
            <ErrorMessage message={formError} />
          </div>
        ) : null}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <TextField
            id="login-email"
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldErrors.email}
            disabled={pending}
            placeholder="name@company.example"
          />

          <TextField
            id="login-password"
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={fieldErrors.password}
            disabled={pending}
          />

          <Button
            type="submit"
            pending={pending}
            pendingText="Signing in..."
            className="w-full"
          >
            Sign in
          </Button>
        </form>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-sm text-slate-600">
          Loading sign-in...
        </div>
      }
    >
      <LoginFormInner />
    </Suspense>
  );
}
