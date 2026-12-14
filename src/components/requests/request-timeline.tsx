import {
  formatRequestEventSummary,
  formatUtcTimestamp,
  type RequestEventDto,
} from "@/lib/request-helpers";

interface RequestTimelineProps {
  events: RequestEventDto[];
  locationLabels?: Record<string, string>;
}

export function RequestTimeline({
  events,
  locationLabels,
}: RequestTimelineProps) {
  return (
    <section
      aria-labelledby="request-timeline-heading"
      className="rounded-lg border border-slate-200 bg-white p-6 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="request-timeline-heading"
          className="text-base font-semibold text-slate-900"
        >
          Activity Timeline ({events.length})
        </h2>
        <span className="text-xs text-slate-500">All timestamps in UTC</span>
      </div>

      {events.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">
          No activity recorded yet.
        </p>
      ) : (
        <ol className="mt-4 space-y-4">
          {events.map((event) => {
            const summary = formatRequestEventSummary(event, {
              locationLabels,
            });
            return (
              <li
                key={event.id}
                className="relative rounded-md border border-slate-200 bg-slate-50/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {summary.title}
                    </span>
                    {summary.statusTransition ? (
                      <span className="rounded bg-white px-2 py-0.5 font-mono text-xs text-slate-700 ring-1 ring-slate-300">
                        {summary.statusTransition}
                      </span>
                    ) : null}
                  </div>
                  <time
                    dateTime={event.createdAt}
                    className="font-mono text-xs text-slate-600"
                  >
                    {formatUtcTimestamp(event.createdAt)}
                  </time>
                </div>

                <p className="mt-1 text-xs text-slate-600">
                  By <span className="font-medium text-slate-800">{event.actor.name}</span>
                </p>

                {summary.details.length > 0 ? (
                  <ul className="mt-2 space-y-1 border-t border-slate-200/80 pt-2 text-xs text-slate-700">
                    {summary.details.map((line, index) => (
                      <li key={index} className="whitespace-pre-wrap break-words">
                        {line}
                      </li>
                    ))}
                  </ul>
                ) : null}

                {summary.noteText ? (
                  <p className="mt-2 whitespace-pre-wrap break-words rounded border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800">
                    {summary.noteText}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
