import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BadgeCheck } from "lucide-react";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import type { ThreatActor } from "@shared/types";
import { ik } from "../keys";
import { curateActor } from "./data";

interface CurateButtonProps {
  actor: ThreatActor;
  size?: "sm" | "md";
}

/** Accept a team's proposed actor into the catalog. */
export function CurateButton({ actor, size = "sm" }: CurateButtonProps): ReactElement {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const curate = async () => {
    setBusy(true);
    try {
      await curateActor(actor.id);
      toast(`${actor.name} is now in the catalog`);
      void qc.invalidateQueries({ queryKey: ik.all });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      size={size}
      icon={<BadgeCheck size={13} />}
      busy={busy}
      title="Accept the proposal into the catalog; every team can then attribute to it"
      onClick={curate}
    >
      Curate
    </Button>
  );
}
