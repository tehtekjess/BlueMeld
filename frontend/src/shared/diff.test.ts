import { describe, expect, it } from "vitest";
import { markLines } from "./diff";

const line = (text: string, changed: boolean) => ({ text, changed });

describe("markLines", () => {
  it("marks nothing in a text the other has whole", () => {
    expect(markLines("beacon\nevery 60s", "beacon\nevery 60s")).toEqual([
      line("beacon", false),
      line("every 60s", false),
    ]);
  });

  it("marks the lines the other text lacks, keeping the text's order", () => {
    expect(markLines("beacon\nevery 30s\nfrom WKS-OPS-11", "beacon\nevery 60s\nfrom WKS-OPS-11")).toEqual([
      line("beacon", false),
      line("every 30s", true),
      line("from WKS-OPS-11", false),
    ]);
  });

  it("marks a one-line text that changed at all", () => {
    expect(markLines("every 30s", "every 60s")).toEqual([line("every 30s", true)]);
  });

  it("keeps blank and repeated lines, each marked by whether the other has such a line", () => {
    expect(markLines("a\n\na", "a")).toEqual([line("a", false), line("", true), line("a", false)]);
  });

  it("reads an empty text as one blank line", () => {
    expect(markLines("", "posted")).toEqual([line("", true)]);
  });
});
