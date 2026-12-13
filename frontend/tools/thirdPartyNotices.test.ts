import { describe, expect, it } from "vitest";
import type { Rollup } from "vite";
import {
  bannerComment,
  bundledRoots,
  formatNotices,
  packageRoot,
  readPackage,
  thirdPartyNotices,
  type BundledPackage,
  type NoticePlacement,
  type PackageFiles,
} from "./thirdPartyNotices";

const NM = "C:/w/frontend/node_modules";
const MIT = "MIT License\n\nCopyright (c) Meta Platforms, Inc. and affiliates.";
const ISC = "Copyright 2010-2021 Mike Bostock\n\nPermission to use, copy, modify ...";

/** A folder tree as a table of paths and contents. */
function filesOf(table: Record<string, string>): PackageFiles {
  return {
    read: (path) => {
      const text = table[path];
      return text === undefined ? Promise.reject(new Error(`no file ${path}`)) : Promise.resolve(text);
    },
    list: (dir) =>
      Promise.resolve(
        Object.keys(table)
          .filter((path) => path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes("/"))
          .map((path) => path.slice(dir.length + 1)),
      ),
  };
}

function manifest(name: string, version: string, license?: string): string {
  return JSON.stringify({ name, version, license });
}

const FILES = filesOf({
  [`${NM}/react/package.json`]: manifest("react", "19.3.0", "MIT"),
  [`${NM}/react/LICENSE`]: `${MIT}\n`,
  [`${NM}/react/README.md`]: "# react",
  [`${NM}/d3-zoom/package.json`]: manifest("d3-zoom", "3.0.0", "ISC"),
  [`${NM}/d3-zoom/LICENSE`]: ISC,
  [`${NM}/@tanstack/query-core/package.json`]: manifest("@tanstack/query-core", "5.103.2", "MIT"),
  [`${NM}/@tanstack/query-core/LICENSE.md`]: "MIT License\n\nCopyright (c) 2021-present Tanner Linsley",
});

function chunk(code: string, modules: Record<string, number>): Rollup.OutputChunk {
  const rendered = Object.fromEntries(Object.entries(modules).map(([id, length]) => [id, { renderedLength: length }]));
  return { type: "chunk", code, modules: rendered } as unknown as Rollup.OutputChunk;
}

type GenerateBundle = (
  this: { emitFile: (file: Rollup.EmittedAsset) => string },
  options: Rollup.NormalizedOutputOptions,
  bundle: Rollup.OutputBundle,
  isWrite: boolean,
) => Promise<void>;

/** Runs the plugin's hook on `bundle` as the build would, and returns the files it emitted. */
async function build(placement: NoticePlacement, bundle: Rollup.OutputBundle): Promise<Rollup.EmittedAsset[]> {
  const emitted: Rollup.EmittedAsset[] = [];
  const hook = thirdPartyNotices(placement, FILES).generateBundle as unknown as GenerateBundle;
  const context = {
    emitFile: (file: Rollup.EmittedAsset) => {
      emitted.push(file);
      return file.fileName ?? "";
    },
  };
  await hook.call(context, {} as Rollup.NormalizedOutputOptions, bundle, true);
  return emitted;
}

describe("the package a module belongs to", () => {
  it("is the folder under node_modules, scope included", () => {
    expect(packageRoot(`${NM}/react/cjs/react.production.js`)).toBe(`${NM}/react`);
    expect(packageRoot(`${NM}/@tanstack/query-core/build/modern/index.js`)).toBe(`${NM}/@tanstack/query-core`);
  });

  it("is the innermost package when one is nested in another", () => {
    expect(packageRoot(`${NM}/react-dom/node_modules/scheduler/index.js`)).toBe(
      `${NM}/react-dom/node_modules/scheduler`,
    );
  });

  it("reads a Windows path and ignores a query", () => {
    expect(packageRoot("C:\\w\\frontend\\node_modules\\d3-zoom\\src\\zoom.js?commonjs-es-import")).toBe(
      `${NM}/d3-zoom`,
    );
  });

  it("is none for our own code and for the bundler's own modules", () => {
    expect(packageRoot("C:/w/frontend/src/shared/api.ts")).toBeNull();
    expect(packageRoot(`\0${NM}/react/index.js?commonjs-exports`)).toBeNull();
  });
});

describe("the packages a bundle holds", () => {
  it("are those with code in a chunk, each once, and not one tree-shaken to nothing", () => {
    const roots = bundledRoots([
      chunk("a", { [`${NM}/react/index.js`]: 10, [`${NM}/d3-zoom/src/zoom.js`]: 0, "C:/w/frontend/src/main.tsx": 5 }),
      chunk("b", { [`${NM}/react/cjs/react.production.js`]: 20 }),
    ]);
    expect(roots).toEqual([`${NM}/react`]);
  });
});

describe("reading a package", () => {
  it("takes its name, version and license, and the text of its license file rather than another file", async () => {
    expect(await readPackage(`${NM}/react`, FILES)).toEqual({
      name: "react",
      version: "19.3.0",
      license: "MIT",
      text: MIT,
    });
    expect((await readPackage(`${NM}/@tanstack/query-core`, FILES)).text).toContain("Tanner Linsley");
  });

  it("says so when the manifest names no license, and still carries the file's text", async () => {
    const files = filesOf({ "/n/x/package.json": manifest("x", "1.0.0"), "/n/x/COPYING": "Copyright X" });
    expect(await readPackage("/n/x", files)).toMatchObject({ license: "license not stated", text: "Copyright X" });
  });

  it("stops the build when a package has no license file", async () => {
    const files = filesOf({ "/n/y/package.json": manifest("y", "2.0.0", "MIT"), "/n/y/README.md": "# y" });
    await expect(readPackage("/n/y", files)).rejects.toThrow(
      "The package y 2.0.0 has no license file, so the build can't carry its notice. Check its license before bundling it.",
    );
  });
});

describe("the notices", () => {
  const zoom: BundledPackage = { name: "d3-zoom", version: "3.0.0", license: "ISC", text: ISC };
  const react: BundledPackage = { name: "react", version: "19.3.0", license: "MIT", text: MIT };

  it("list each package once, in name order, under a heading, with its license and text", () => {
    const text = formatNotices([react, zoom, react]);
    expect(text.startsWith("Third-party software in this build of BlueMeld, each with its license.\n")).toBe(true);
    expect(text.indexOf("d3-zoom 3.0.0 (ISC)\n\nCopyright 2010-2021 Mike Bostock")).toBeLessThan(
      text.indexOf("react 19.3.0 (MIT)\n\nMIT License"),
    );
    expect(text.split("react 19.3.0 (MIT)")).toHaveLength(2);
  });

  it("can't end their comment early, or the script element an exported replay puts them in", () => {
    const comment = bannerComment("a */ b </script> c");
    expect(comment).toBe("/*\na * / b <\\/script> c\n*/\n");
    expect(comment.slice(2, -3)).not.toContain("*/");
  });
});

describe("the plugin", () => {
  const bundled = () => ({
    "assets/index.js": chunk("app();", {
      [`${NM}/react/index.js`]: 10,
      [`${NM}/@tanstack/query-core/build/modern/index.js`]: 30,
      [`${NM}/d3-zoom/src/zoom.js`]: 0,
    }),
  });

  it("writes the notices of every bundled package to a file beside the pages", async () => {
    const [file, ...others] = await build({ file: "third-party-licenses.txt" }, bundled());
    expect(others).toEqual([]);
    expect(file?.fileName).toBe("third-party-licenses.txt");
    const source = String(file?.source);
    expect(source).toContain("react 19.3.0 (MIT)");
    expect(source).toContain("@tanstack/query-core 5.103.2 (MIT)");
    expect(source).not.toContain("d3-zoom");
  });

  it("puts them at the top of the script instead, for the replay player", async () => {
    const bundle = { "bluemeld-replay.js": chunk("play();", { [`${NM}/d3-zoom/src/zoom.js`]: 40 }) };
    expect(await build("banner", bundle)).toEqual([]);
    const code = bundle["bluemeld-replay.js"].code;
    expect(code.startsWith("/*\nThird-party software in this build of BlueMeld")).toBe(true);
    expect(code).toContain("d3-zoom 3.0.0 (ISC)");
    expect(code.endsWith("*/\nplay();")).toBe(true);
  });

  it("leaves a script with no package in it as it was", async () => {
    const bundle = { "bluemeld-replay.js": chunk("play();", { "C:/w/frontend/src/replay-standalone/main.ts": 40 }) };
    await build("banner", bundle);
    expect(bundle["bluemeld-replay.js"].code).toBe("play();");
  });
});
