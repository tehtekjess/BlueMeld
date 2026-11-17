import type { ReactElement } from "react";
import { PageHead } from "./common/PageHead";
import { ClientsPanel } from "./integrations/ClientsPanel";
import { WebhooksPanel } from "./integrations/WebhooksPanel";

/** Service accounts (API clients) and signed webhooks. */
export function IntegrationsPage(): ReactElement {
  return (
    <div className="page">
      <PageHead
        title="Integrations"
        sub="Service accounts for the scoring app, a fusion app, or intake; signed webhooks for chat and other subscribers."
      />
      <ClientsPanel />
      <WebhooksPanel />
    </div>
  );
}
