// The notices of the packages a build bundles. React, d3 and the rest come under licenses that ask for their
// notice to go with every copy, and the minified bundle keeps none of the comments that carried it. This
// plugin reads each bundled package's license file and puts the notices back: in a file beside the app's
// pages, or at the top of the replay player's one script, since every exported replay is a copy too.
import { readdir, readFile } from "node:fs/promises";
import type { Plugin, Rollup } from "vite";

/** A package the build bundled, with the license it came under. */
export interface BundledPackage {
  name: string;
  version: string;
  license: string;
  text: string;
}

/** Where a build's notices go: a file beside its pages, or a comment at the top of each of its scripts. */
export type NoticePlacement = { file: string } | "banner";

/** Reads a package's files: node:fs in the build, a table in the tests. */
export interface PackageFiles {
  read(path: string): Promise<string>;
  list(dir: string): Promise<string[]>;
}

interface Manifest {
  name: string;
  version: string;
  license?: string;
}

const NODE_MODULES = "/node_modules/";
const SCOPE_MARK = "@";
// LICENSE, LICENCE, LICENSE.md, license.txt, LICENSE-MIT, COPYING and the like.
const LICENSE_FILE = /^(licen[cs]e|copying)([.-].*)?$/i;
const LICENSE_NOT_STATED = "license not stated";
const RULE_WIDTH = 100;
const RULE = "-".repeat(RULE_WIDTH);
const HEADING = "Third-party software in this build of BlueMeld, each with its license.";

const NODE_FILES: PackageFiles = { read: (path) => readFile(path, "utf8"), list: (dir) => readdir(dir) };

/** The folder of the package a module id belongs to, or null for our own code and the bundler's own modules. */
export function packageRoot(id: string): string | null {
  if (id.startsWith("\0")) return null;
  const path = id.replaceAll("\\", "/").split("?")[0] ?? "";
  const at = path.lastIndexOf(NODE_MODULES);
  if (at < 0) return null;
  const [first = "", second = ""] = path.slice(at + NODE_MODULES.length).split("/");
  const name = first.startsWith(SCOPE_MARK) ? `${first}/${second}` : first;
  return `${path.slice(0, at)}${NODE_MODULES}${name}`;
}

/** The folders of the packages with code in these chunks. A module tree-shaken to nothing doesn't count. */
export function bundledRoots(chunks: readonly Rollup.OutputChunk[]): string[] {
  const roots = new Set<string>();
  for (const chunk of chunks) {
    for (const [id, module] of Object.entries(chunk.modules)) {
      const root = module.renderedLength > 0 ? packageRoot(id) : null;
      if (root) roots.add(root);
    }
  }
  return [...roots];
}

/** A bundled package's name, version and license, and the text of its license file. */
export async function readPackage(root: string, files: PackageFiles): Promise<BundledPackage> {
  const manifest = JSON.parse(await files.read(`${root}/package.json`)) as Manifest;
  const licenseFile = (await files.list(root)).find((name) => LICENSE_FILE.test(name));
  if (!licenseFile) {
    throw new Error(
      `The package ${manifest.name} ${manifest.version} has no license file, so the build can't carry its notice. ` +
        "Check its license before bundling it.",
    );
  }
  return {
    name: manifest.name,
    version: manifest.version,
    license: manifest.license ?? LICENSE_NOT_STATED,
    text: (await files.read(`${root}/${licenseFile}`)).trim(),
  };
}

/** The notices as one text: a heading, then each package in name order with its license text. */
export function formatNotices(packages: readonly BundledPackage[]): string {
  const unique = new Map(packages.map((p) => [`${p.name}@${p.version}`, p]));
  const sorted = [...unique.values()].sort(
    (a, b) => a.name.localeCompare(b.name, "en") || a.version.localeCompare(b.version, "en"),
  );
  const sections = sorted.map((p) => `${p.name} ${p.version} (${p.license})\n\n${p.text}\n`);
  return [`${HEADING}\n`, ...sections].join(`\n${RULE}\n\n`);
}

/** `text` as a comment that can't end early: no `*\/` to close the comment, and no `</` to close the page's
 *  script element when an exported replay inlines the script. */
export function bannerComment(text: string): string {
  const safe = text.replaceAll("*/", "* /").replaceAll("</", "<\\/");
  return `/*\n${safe}\n*/\n`;
}

/** Puts the notices of every package the build bundles where `placement` says. It runs after minifying, so
 *  nothing strips the banner. */
export function thirdPartyNotices(placement: NoticePlacement, files: PackageFiles = NODE_FILES): Plugin {
  return {
    name: "bluemeld-third-party-notices",
    apply: "build",
    async generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((item): item is Rollup.OutputChunk => item.type === "chunk");
      const packages = await Promise.all(bundledRoots(chunks).map((root) => readPackage(root, files)));
      const notices = formatNotices(packages);
      if (placement !== "banner") {
        this.emitFile({ type: "asset", fileName: placement.file, source: notices });
      } else if (packages.length > 0) {
        for (const chunk of chunks) chunk.code = bannerComment(notices) + chunk.code;
      }
    },
  };
}
