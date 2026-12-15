import type { ReactElement } from "react";
import { HTTP_STATUS } from "@shared/api";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { RefusalNotice } from "./RefusalNotice";
import { SetupCard } from "./SetupCard";
import { SetupClosed } from "./SetupClosed";
import { SetupSteps } from "./SetupSteps";
import { refusalOf } from "./useSetup";
import { useSetupWindow, type SetupWindowLoad } from "./useSetupWindow";
import "./setup.css";

interface SetupPageProps {
  /** The page came over plain HTTP from another machine: the first step warns. */
  plainHttp: boolean;
}

/** "Set up BlueMeld", shown at `/` instead of the sign-in form while the server has no organization: the steps while
 * the setup is open, or how to open it again once it has closed. */
export function SetupPage({ plainHttp }: SetupPageProps): ReactElement {
  const load = useSetupWindow();
  if (load.state?.open) return <SetupSteps plainHttp={plainHttp} closesAt={load.state.closes_at} />;
  if (load.state && !load.error)
    return <SetupClosed minutes={load.state.window_minutes} onCheck={load.reload} checking={load.loading} />;
  return (
    <SetupCard title="Set up BlueMeld">
      <Unloaded load={load} />
    </SetupCard>
  );
}

/** Before the server has said whether the setup is open: loading, the failure, or that it is set up already. */
function Unloaded({ load }: { load: SetupWindowLoad }): ReactElement {
  if (!load.error) return <Loading />;
  const refusal = refusalOf(load.error);
  if (refusal.status === HTTP_STATUS.notFound) return <RefusalNotice refusal={refusal} />;
  return <LoadError error={load.error} title="Could not reach BlueMeld" onRetry={load.reload} />;
}
