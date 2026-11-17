import { describe, expect, it } from "vitest";
import board from "../test/fixtures/api/investigation.json";
import report from "../test/fixtures/api/intel-ttp-report-review.json";
import version from "../test/fixtures/api/intel-version.json";
import workspaces from "../test/fixtures/api/workspaces.json";
import { ik, INTEL_STORAGE, INTEL_TOPICS } from "./keys";

const invId = board.investigation.id;
const wsId = workspaces[0]!.id;
const actorId = report.threat_actor.id;
const filters = { status: "accepted", ws: wsId, actor: actorId, attack: "T1048", q: "exfil" };

describe("Intel query keys", () => {
  it.each([
    ["overview", ik.overview],
    ["queue", ik.queue],
    ["ttpReports", ik.ttpReports(filters)],
    ["releasable", ik.releasable(wsId)],
    ["ttp", ik.ttp(report.id)],
    ["ttpVersions", ik.ttpVersions(report.id)],
    ["version", ik.version(version.id)],
    ["versions", ik.versions(wsId, actorId)],
    ["investigations", ik.investigations("open", wsId, "beacon")],
    ["workspaceInvestigations", ik.workspaceInvestigations(wsId)],
    ["askableInvestigations", ik.askableInvestigations(wsId)],
    ["teamChart", ik.teamChart(wsId)],
    ["actors", ik.actors],
    ["actor", ik.actor(actorId)],
    ["actorReplay", ik.actorReplay(actorId, true)],
    ["briefVersion", ik.briefVersion(version.id)],
    ["actions", ik.actions("raised")],
    ["questions", ik.questions],
    ["questionList", ik.questionList("open", "intel")],
    ["questionPeople", ik.questionPeople(wsId)],
    ["iocs", ik.iocs("candidates")],
    ["iocCounts", ik.iocCounts],
    ["observable", ik.observable(report.observables[0]!.observable_id)],
    ["overlaps", ik.overlaps],
    ["bulletins", ik.bulletins],
    ["bulletin", ik.bulletin(null)],
    ["cop", ik.cop],
    ["copMap", ik.copMap],
    ["copSystems", ik.copSystems],
    ["copLinkCandidates", ik.copLinkCandidates],
    ["copReleases", ik.copReleases],
    ["copRelease", ik.copRelease(wsId)],
    ["copUpload", ik.copUpload(wsId)],
    ["library", ik.library("canned-questions")],
    ["coachControls", ik.coachControls],
    ["canned", ik.canned],
    ["templates", ik.templates],
    ["templateResolve", ik.templateResolve("T1048")],
  ] as const)("keeps %s under the Intel key, so the bundle's live topic refreshes it", (_name, key) => {
    expect(key.slice(0, ik.all.length)).toEqual([...ik.all]);
  });

  it("keeps a board's parts under the board's key, which the board's live topic refreshes", () => {
    expect(ik.boardPart(invId, "cards").slice(0, 2)).toEqual([...ik.board(invId)]);
    expect(ik.board(invId).slice(0, 1)).toEqual([...ik.boards]);
  });

  it("keeps the version draft out of the Intel keys, so a live refresh never clobbers unsaved edits", () => {
    expect(ik.versionDraft(report.id)[0]).not.toBe(ik.all[0]);
  });

  it("orders the TTP report filters in the key, so each filter combination is its own query", () => {
    expect(ik.ttpReports(filters)).toEqual(["intel", "ttp-reports", "accepted", wsId, actorId, "T1048", "exfil"]);
    expect(ik.ttpReports({ ...filters, ws: actorId, actor: wsId })).not.toEqual(ik.ttpReports(filters));
  });

  it("shares the workspace and technique keys with the other bundles", () => {
    expect(ik.workspaces).toEqual(["workspaces"]);
    expect(ik.techniques("phish")).toEqual(["techniques", "phish"]);
  });
});

describe("Intel live topics and storage", () => {
  it("names an investigation's live topic after the board", () => {
    expect(INTEL_TOPICS.investigation(invId)).toBe(`inv:${invId}`);
    expect(INTEL_TOPICS.intel).toBe("intel");
  });

  it("keeps the storage key it shipped with, so saved uploads survive an upgrade", () => {
    expect(INTEL_STORAGE.pendingUploads).toBe("intel.cop.uploads");
  });
});
