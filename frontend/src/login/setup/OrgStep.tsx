import type { ReactElement } from "react";
import { DEFAULT_LABELS, EXERCISE_LABELS } from "@shared/labelSets";
import { Callout } from "@shared/ui/Callout";
import { ChoiceList, type Choice } from "@shared/ui/ChoiceList";
import { Field } from "@shared/ui/Field";
import type { Purpose } from "./setupForm";
import type { SetupFlow } from "./useSetup";

/** A label set's words for the teams, the review cell, its releases and Gold, as the choices name them. */
function wordsOf(labels: Readonly<Record<string, string | undefined>>): string {
  return [labels.workspaces, labels.intel_cell, labels.bulletins, labels.gold].filter(Boolean).join(", ");
}

/** The words an organization starts with for `purpose`: the exercise's over the standard ones for an exercise. */
function labelsFor(purpose: Purpose): Readonly<Record<string, string | undefined>> {
  return purpose === "exercise" ? { ...DEFAULT_LABELS, ...EXERCISE_LABELS } : DEFAULT_LABELS;
}

/** What each purpose changes: the words, and the coach. */
const PURPOSES: readonly Choice<Purpose>[] = [
  {
    value: "incidents",
    label: "Real incidents",
    hint: `The standard words (${wordsOf(labelsFor("incidents"))}). The coach is operational: it may draft labelled queries, name techniques and propose containment.`,
  },
  {
    value: "exercise",
    label: "An exercise",
    hint: `The words exercises use (${wordsOf(labelsFor("exercise"))}). The coach trains: it asks questions and never names a technique or writes a query, so the teams find the answers themselves.`,
  },
];

interface OrgStepProps {
  flow: SetupFlow;
  /** The page came over plain HTTP from another machine. */
  plainHttp: boolean;
}

/** Step 1: the organization's name, its short name (slug), and whether it runs real incidents or an exercise; first,
 * a warning when the password chosen next would cross the network unencrypted. */
export function OrgStep({ flow, plainHttp }: OrgStepProps): ReactElement {
  const { draft: d, problems } = flow;
  const labels = labelsFor(d.purpose);
  return (
    <>
      {plainHttp && (
        <Callout tone="warn" role="alert">
          This page came over plain HTTP from another machine, so the password you choose in step 2 would cross the
          network unencrypted. Open BlueMeld over HTTPS to set it up, or through an SSH tunnel from your computer:{" "}
          <span className="mono">ssh -L 8000:localhost:8000 &lt;the server&gt;</span>, then http://localhost:8000 (with
          your BLUEMELD_PORT in place of 8000).
        </Callout>
      )}
      <Field label="Organization name" error={problems.name}>
        <input
          className="input"
          value={d.name}
          onChange={(e) => flow.setName(e.target.value)}
          placeholder="e.g. Halcyon Health"
          autoFocus
        />
      </Field>
      <Field
        label="Short name"
        hint="Suggested from the name. People type it when they sign in, if this server holds more than one organization, and BlueMeld's command-line tools name the organization by it. It can't be changed later."
        error={problems.slug}
      >
        <input
          className="input mono"
          value={d.slug}
          onChange={(e) => {
            flow.set("slug", e.target.value);
            flow.set("slugTyped", true);
          }}
          spellCheck={false}
          autoCapitalize="none"
        />
      </Field>
      <div className="field">
        <label>What it&apos;s for</label>
        <ChoiceList
          name="purpose"
          label="What it's for"
          choices={PURPOSES}
          value={d.purpose}
          onChange={(p) => flow.set("purpose", p)}
        />
        <div className="hint">
          Either way, a team&apos;s report goes to the {labels.intel_cell}, then to {labels.management}, who decides.
          The words, the coach and this review pipeline can all be changed later in Admin.
        </div>
      </div>
    </>
  );
}
