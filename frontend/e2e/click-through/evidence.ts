// The stories' evidence files (ux-testing/<story>/artifacts). Each starts with notes for the facilitator, "# source:"
// and "# how:" among them: where it was found and the search that found it. A hunter gets the rest, and types those two
// into Add findings.
import { readFileSync } from "node:fs";
import path from "node:path";

const STORIES = path.join(import.meta.dirname, "../../../ux-testing");

export interface Evidence {
  file: string;
  /** Where it was found, as Add findings lists sources ("Kibana / Elastic"). */
  source: string;
  /** The search or command that found it. */
  search: string;
  /** What is pasted. */
  text: string;
}

const note = (notes: readonly string[], name: string): string =>
  notes
    .find((line) => line.startsWith(`# ${name}:`))
    ?.slice(name.length + 3)
    .trim() ?? "";

/** One of a story's evidence files, by its path under `artifacts/`. */
export function readEvidence(folder: string, file: string): Evidence {
  const lines = readFileSync(path.join(STORIES, folder, "artifacts", file), "utf8").split(/\r?\n/);
  const body = lines.findIndex((line) => !line.startsWith("#"));
  const notes = lines.slice(0, body);
  return {
    file,
    source: note(notes, "source").replace(/ \(.*$/, ""),
    search: note(notes, "how"),
    text: lines.slice(body).join("\n").trim(),
  };
}

/** A file of the story's `setup/` folder. */
export function readSetup(folder: string, file: string): Buffer {
  return readFileSync(path.join(STORIES, folder, "setup", file));
}
