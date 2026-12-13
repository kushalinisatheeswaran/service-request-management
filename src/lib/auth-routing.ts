import type { UserRole } from "./api-client";

export interface NavItem {
  href: string;
  label: string;
}

export function getDefaultRouteForRole(role: UserRole): string {
  switch (role) {
    case "INTAKE":
    case "COORDINATOR":
      return "/customers";
    case "TECHNICIAN":
      return "/my-work";
  }
}

export function canAccessCustomers(role: UserRole | null | undefined): boolean {
  return role === "INTAKE" || role === "COORDINATOR";
}

export function canManageCustomers(role: UserRole | null | undefined): boolean {
  return role === "INTAKE";
}

export function canAccessRequests(role: UserRole | null | undefined): boolean {
  return role === "INTAKE" || role === "COORDINATOR";
}

export function canCreateRequest(role: UserRole | null | undefined): boolean {
  return role === "INTAKE";
}

export function getNavItemsForRole(role: UserRole): NavItem[] {
  if (role === "INTAKE") {
    return [
      { href: "/customers", label: "Customers" },
      { href: "/requests", label: "Requests" },
      { href: "/requests/new", label: "New request" },
    ];
  }
  if (role === "COORDINATOR") {
    return [
      { href: "/customers", label: "Customers" },
      { href: "/requests", label: "Requests" },
    ];
  }
  return [{ href: "/my-work", label: "My work" }];
}

export function sanitizeReturnPath(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) return null;
  // Reject protocol-relative ("//evil.com"), backslash tricks ("/\evil"), or control chars
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return null;
  if (/[\r\n]/.test(trimmed)) return null;
  if (trimmed === "/login" || trimmed.startsWith("/login?")) return null;
  return trimmed;
}

export function resolvePostLoginPath(
  role: UserRole,
  returnPath?: string | null,
): string {
  const safePath = sanitizeReturnPath(returnPath);
  if (!safePath) {
    return getDefaultRouteForRole(role);
  }
  if (safePath.startsWith("/customers") && !canAccessCustomers(role)) {
    return getDefaultRouteForRole(role);
  }
  if (safePath === "/customers/new" && !canManageCustomers(role)) {
    return getDefaultRouteForRole(role);
  }
  if (
    (safePath === "/requests/new" || safePath.startsWith("/requests/new?")) &&
    !canCreateRequest(role)
  ) {
    return getDefaultRouteForRole(role);
  }
  if (
    (safePath === "/requests" || safePath.startsWith("/requests?")) &&
    !canAccessRequests(role)
  ) {
    return getDefaultRouteForRole(role);
  }
  if (safePath.startsWith("/my-work") && role !== "TECHNICIAN") {
    return getDefaultRouteForRole(role);
  }
  return safePath;
}
