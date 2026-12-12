export function assertDestructiveDbAllowed(actionName: string): void {
  if (process.env.ALLOW_DESTRUCTIVE_DB !== "true") {
    throw new Error(
      `Refusing to run destructive database action "${actionName}". Set ALLOW_DESTRUCTIVE_DB=true to proceed.`,
    );
  }
}
