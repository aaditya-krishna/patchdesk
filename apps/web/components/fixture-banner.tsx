import type { ReactElement } from "react";

export function FixtureBanner(): ReactElement {
  return (
    <div
      role="status"
      data-testid="fixture-mode-banner"
      className="bg-amber-400 px-4 py-1.5 text-center text-sm font-medium text-amber-950"
    >
      Fixture mode: anonymous local access as &quot;fixture-developer&quot;. Not for deployed
      environments.
    </div>
  );
}
