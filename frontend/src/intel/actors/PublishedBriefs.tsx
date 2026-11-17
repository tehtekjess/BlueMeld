import { useState, type ReactElement } from "react";
import { BookOpenCheck } from "lucide-react";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { Tlp } from "@shared/ui/Tlp";
import type { ActorProfile } from "@shared/types";
import { BriefVersionModal } from "./BriefVersionModal";
import { MovedNote } from "./MovedNote";

/** The actor's published briefs, newest first; each opens in a dialog. */
export function PublishedBriefs({ a }: { a: ActorProfile }): ReactElement {
  const [open, setOpen] = useState<string | null>(null);
  if (!a.brief_versions.length)
    return (
      <div className="panel">
        <Empty icon={<BookOpenCheck size={28} />} title="No published briefs yet" />
      </div>
    );
  return (
    <>
      <div className="panel">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Version</th>
                <th>TLP</th>
                <th>Change note</th>
                <th className="num">Reports</th>
                <th>Published</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {a.brief_versions.map((v) => (
                <tr key={v.id}>
                  <td>
                    <b>v{v.number}</b>
                  </td>
                  <td>
                    <Tlp tlp={v.tlp} />
                  </td>
                  <td className="small">
                    {v.change_note}
                    <MovedNote v={v} />
                  </td>
                  <td className="num">{v.report_count}</td>
                  <td className="nowrap small">
                    {fmtTime(v.published_at)}
                    <div className="muted tiny">{v.published_by_name}</div>
                  </td>
                  <td>
                    <Button size="sm" onClick={() => setOpen(v.id)}>
                      Open
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {open && <BriefVersionModal id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
