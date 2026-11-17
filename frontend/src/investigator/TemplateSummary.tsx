import type { ReactElement } from "react";
import type { ResolvedTemplate, TemplateField } from "@shared/types";
import { describeField, requiredLines } from "./attack";

/** The resolved TTP template as a checklist: required fields (grouped "either / or" where the
 * template allows alternatives), then recommended ones. */
export function TemplateSummary({ tpl }: { tpl: ResolvedTemplate }): ReactElement {
  const required = tpl.fields.filter((f) => f.requirement === "required");
  const recommended = tpl.fields.filter((f) => f.requirement !== "required");
  const chain = tpl.chain.filter((c): c is string => !!c);
  return (
    <div className="col" style={{ gap: 10 }}>
      {chain.length > 1 && (
        <div className="small faint">
          Builds on the base template
          {chain.slice(0, -1).length ? ` and ${chain.slice(0, -1).join(", ")}` : ""}.
        </div>
      )}
      <div>
        <div className="small" style={{ fontWeight: 650, marginBottom: 4 }}>
          Required
        </div>
        <ul className="tpl-fields">
          {requiredLines(required).map(({ field, alternatives }) =>
            alternatives ? (
              <li key={field.key}>
                <b>At least one of:</b>
                <ul>
                  {alternatives.map((a) => (
                    <FieldLine key={a.key} f={a} />
                  ))}
                </ul>
              </li>
            ) : (
              <FieldLine key={field.key} f={field} />
            ),
          )}
        </ul>
      </div>
      {recommended.length > 0 && (
        <div>
          <div className="small" style={{ fontWeight: 650, marginBottom: 4 }}>
            Recommended
          </div>
          <ul className="tpl-fields">
            {recommended.map((f) => (
              <FieldLine key={f.key} f={f} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function FieldLine({ f }: { f: TemplateField }): ReactElement {
  return (
    <li>
      <span>{f.label}</span> <span className="muted small">· {describeField(f)}</span>
      {f.help && <div className="small faint">{f.help}</div>}
    </li>
  );
}
