export function ErrorMessage({
  title,
  message,
  onDismiss,
}: {
  title?: string;
  message: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
    >
      <div>
        {title ? <p className="font-semibold">{title}</p> : null}
        <p className={title ? "mt-0.5" : ""}>{message}</p>
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          className="rounded px-2 py-0.5 text-xs font-medium text-red-800 hover:bg-red-100"
        >
          Dismiss
        </button>
      ) : null}
    </div>
  );
}
