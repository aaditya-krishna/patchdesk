import type { EvalMetric, EvalRunSummary } from "@patchdesk/shared";
import type { ReactElement } from "react";

export function formatMetric({ value, unit }: EvalMetric): string {
  if (value === null) {
    return "not measured";
  }
  switch (unit) {
    case "ratio":
      return `${(value * 100).toFixed(1)}%`;
    case "score":
      return value.toFixed(3);
    case "count":
      return String(value);
    case "ms":
      return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
    case "usd":
      return `$${value.toFixed(2)}`;
  }
}

export function EvalFixtureBadge(): ReactElement {
  return (
    <span
      data-testid="eval-fixture-badge"
      title="A fixture produced these results, not a model"
      className="inline-flex rounded border border-amber-500 px-1.5 py-0.5 text-xs font-semibold tracking-wide text-amber-700 uppercase dark:text-amber-300"
    >
      fixture
    </span>
  );
}

export function EvalMetrics({ run }: { run: EvalRunSummary }): ReactElement {
  const components = [...new Set(run.metrics.map((item) => item.component))];
  return (
    <div className="space-y-2 text-sm">
      {components.map((component) => (
        <div key={component}>
          <h3 className="text-xs font-semibold text-zinc-500">{component}</h3>
          <dl className="flex flex-wrap gap-x-6 gap-y-1">
            {run.metrics
              .filter((item) => item.component === component)
              .map((item) => (
                <div key={item.name} className="flex gap-2">
                  <dt className="text-zinc-600 dark:text-zinc-400">{item.name}</dt>
                  <dd className="font-medium">{formatMetric(item)}</dd>
                </div>
              ))}
          </dl>
        </div>
      ))}
      {run.notRun.map((reason) => (
        <p key={reason} className="break-words text-amber-700 dark:text-amber-300">
          not_run: {reason}
        </p>
      ))}
    </div>
  );
}
