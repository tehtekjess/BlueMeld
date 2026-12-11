// A coach card's text as formatted text: the small part of Markdown the coach is asked to write (SPEC 5).
// Paragraphs, bulleted and numbered lists, bold, italics, inline code and fenced code blocks show as such; a
// heading shows as a bold line, and a horizontal rule is dropped. A card, evidence item or event the coach cites by
// id shows as a short tag; on the board, it and the values and reports the answer names open (coachLinks.tsx). An
// item of a team's plan it cites shows as the item's own words, given `words`. A link or an image shows as its words (and the address
// beside them, as text): nothing in a coach's answer is ever fetched or followed. Everything is React text, so markup
// in the answer is shown, never run.
// A hostile answer must not freeze the board, so every pattern here takes time linear in the text: no two
// quantifiers next to each other can match the same characters, and each inline rule reads a line about once.
import { Fragment, useMemo, type ReactElement, type ReactNode } from "react";
import {
  Cited,
  CodeSpan,
  CoachLinksContext,
  Plain,
  PlanWordsContext,
  type CoachLinks,
  type PlanWords,
} from "./coachLinks";

type Block =
  | { kind: "p"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[]; start: number }
  | { kind: "code"; text: string };

const FENCE = /^\s*(```|~~~)/;
// The words start at a non-space, so the spaces before them can be split only one way (a line separator such as
// U+2028, which `.` doesn't match, made `\s+(.*)$` try every split). The closing #s are cut off by `headingText`.
const HEADING = /^\s{0,3}#{1,6}\s+(\S.*)?$/;
const BULLET = /^\s*[-*+•]\s+(\S.*)?$/;
const NUMBERED = /^\s*(\d{1,4})[.)]\s+(\S.*)?$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?/;
/** A list item's next line that carries on its text: indented, and not a new item. */
const CONTINUATION = /^\s{2,}\S/;

function isBlank(line: string): boolean {
  return !line.trim();
}

/** Line `i`, or "" past the end. */
function lineAt(lines: readonly string[], i: number): string {
  return lines[i] ?? "";
}

/** Does the line start a block other than a paragraph? */
function startsBlock(line: string): boolean {
  return FENCE.test(line) || HEADING.test(line) || BULLET.test(line) || NUMBERED.test(line) || RULE.test(line);
}

/** The fenced code block that starts at `start`, and the line after it (an unclosed fence runs to the end). */
function readFence(lines: readonly string[], start: number): [Block, number] {
  const body: string[] = [];
  let i = start + 1;
  while (i < lines.length && !FENCE.test(lineAt(lines, i))) body.push(lineAt(lines, i++));
  return [{ kind: "code", text: body.join("\n") }, i + 1];
}

/** What line `i` adds to a list of `item`s: a new item, more of the last item's text, a blank line between two
 * items (nothing), or the end of the list (null). */
function listLine(
  lines: readonly string[],
  i: number,
  item: RegExp,
  hasItems: boolean,
): ["item" | "more", string] | [] | null {
  const line = lineAt(lines, i);
  const m = item.exec(line);
  if (m) return ["item", m[m.length - 1] ?? ""];
  if (hasItems && CONTINUATION.test(line) && !startsBlock(line)) return ["more", line.trim()];
  if (isBlank(line) && item.test(lineAt(lines, i + 1))) return []; // a loose list
  return null;
}

/** The list of one kind that starts at `start` (blank lines between its items included), and the line after it. */
function readList(lines: readonly string[], start: number, item: RegExp): [string[], number] {
  const items: string[] = [];
  let i = start;
  for (let read = listLine(lines, i, item, false); read; read = listLine(lines, ++i, item, items.length > 0)) {
    if (read.length === 0) continue; // a loose list's blank line
    const [what, text] = read;
    items.push(what === "item" ? text : `${items.pop() ?? ""} ${text}`);
  }
  return [items, i];
}

/** The paragraph that starts at `start` (its lines kept as lines), and the line after it. */
function readParagraph(lines: readonly string[], start: number): [Block, number] {
  const kept: string[] = [lineAt(lines, start).replace(QUOTE, "")];
  let i = start + 1;
  while (i < lines.length && !isBlank(lineAt(lines, i)) && !startsBlock(lineAt(lines, i)))
    kept.push(lineAt(lines, i++).replace(QUOTE, ""));
  return [{ kind: "p", text: kept.join("\n") }, i];
}

/** A heading's words without the #s that may close it ("## Next steps ##"); a word's own # ("C#") stays. Cut with
 * string operations: a pattern that did it (`(.*?)\s*#*\s*$`) took time cubic in a run of spaces. */
function headingText(words: string): string {
  const text = words.trimEnd();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end -= 1;
  const rest = text.slice(0, end);
  const trimmed = rest.trimEnd();
  return !trimmed || trimmed !== rest ? trimmed : text;
}

/** The block that starts at line `i` (null for a blank line or a rule), and the line after it. */
function readBlock(lines: readonly string[], i: number): [Block | null, number] {
  const line = lineAt(lines, i);
  if (isBlank(line) || RULE.test(line)) return [null, i + 1];
  if (FENCE.test(line)) return readFence(lines, i);
  const heading = HEADING.exec(line);
  if (heading) return [{ kind: "heading", text: headingText(heading[1] ?? "") }, i + 1];
  const numbered = NUMBERED.exec(line);
  if (numbered) {
    const [items, next] = readList(lines, i, NUMBERED);
    return [{ kind: "ol", items, start: Number(numbered[1]) }, next];
  }
  if (BULLET.test(line)) {
    const [items, next] = readList(lines, i, BULLET);
    return [{ kind: "ul", items }, next];
  }
  return readParagraph(lines, i);
}

/** The coach's answer as blocks. */
export function coachBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const [block, next] = readBlock(lines, i);
    if (block) blocks.push(block);
    i = next;
  }
  return blocks;
}

/** How deep bold or italics may nest before the rest shows as it is written. */
const MAX_NESTING = 3;

/** A link's or an image's words, with its address beside them when they differ: shown, never followed. */
function linkText(words: string, address: string): string {
  return !address || words === address ? words : `${words} (${address})`;
}

/** One kind of inline formatting: its pattern, and what a match shows (given its groups, "" for one unmatched). */
interface InlineRule {
  re: RegExp;
  show: (groups: string[], key: string, depth: number) => ReactNode;
}

const strong: InlineRule["show"] = ([text = ""], key, depth) => <strong key={key}>{inline(text, depth + 1)}</strong>;
const em: InlineRule["show"] = ([text = ""], key, depth) => <em key={key}>{inline(text, depth + 1)}</em>;

/** In order of precedence where two start at the same place. Italics take a single star, or underscores around a
 * whole word, so `user_name` and `2 * 3` stay as they are. A link's or an image's words hold no `[`, so each `[`
 * is read to the next one only; its address is the characters up to a space or `)`, then, after a space, the rest
 * up to `)` (a title), so an unclosed `(` is read once rather than split every way. */
const INLINE_RULES: readonly InlineRule[] = [
  {
    re: /\[(crd|ev|evt|phy|pqn|pkn|req|prw|pst)_([0-9A-Za-z]{6,})\]/g,
    show: ([prefix = "", id = ""], key) => <Cited key={key} prefix={prefix} id={id} />,
  },
  // an id written without its brackets: only a whole one, so a word like "dev_notes" stays a word
  {
    re: /\b(crd|ev|evt|phy|pqn|pkn|req|prw|pst)_([0-9A-Z]{20,})\b/g,
    show: ([prefix = "", id = ""], key) => <Cited key={key} prefix={prefix} id={id} />,
  },
  { re: /\*\*(.+?)\*\*/g, show: strong },
  { re: /__(.+?)__/g, show: strong },
  { re: /`([^`\n]+)`/g, show: ([code = ""], key) => <CodeSpan key={key} code={code} /> },
  {
    re: /!\[([^[\]]*)\]\(([^)\s]*)(?:\s[^)]*)?\)/g,
    show: ([words = "", address = ""]) => linkText(words || "image", address),
  },
  { re: /\[([^[\]]+)\]\(([^)\s]*)(?:\s[^)]*)?\)/g, show: ([words = "", address = ""]) => linkText(words, address) },
  { re: /(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])/g, show: em },
  { re: /(?<!\w)_(?!\s)([^_\n]+?)(?<!\s)_(?!\w)/g, show: em },
];

/** Each rule's next match in a line, by the rule's place in INLINE_RULES: undefined until it is looked for, null
 * once the rule has none left. */
type Ahead = (RegExpExecArray | null | undefined)[];

/** The first formatting in `text` from `from` on, and the rule it follows. A rule is run again only when its last
 * match starts before `from` (the formatting shown since covered it), so each rule reads the line about once:
 * running every rule from `from` after each match took time quadratic in the matches. */
function nextFormatting(text: string, from: number, ahead: Ahead): [RegExpExecArray, InlineRule] | null {
  let first: [RegExpExecArray, InlineRule] | null = null;
  for (const [i, rule] of INLINE_RULES.entries()) {
    let m = ahead[i];
    if (m === undefined || (m && m.index < from)) {
      rule.re.lastIndex = from; // the patterns are shared (and a nested line reuses them), so always set
      m = rule.re.exec(text);
      ahead[i] = m;
    }
    if (m && (!first || m.index < first[0].index)) first = [m, rule];
  }
  return first;
}

/** One line's inline formatting. */
function inline(text: string, depth = 0): ReactNode[] {
  if (depth > MAX_NESTING) return [text];
  const out: ReactNode[] = [];
  const ahead: Ahead = [];
  let pos = 0;
  for (let found = nextFormatting(text, 0, ahead); found; found = nextFormatting(text, pos, ahead)) {
    const [m, rule] = found;
    if (m.index > pos) out.push(<Plain key={`${depth}-p${pos}`} text={text.slice(pos, m.index)} />);
    out.push(
      rule.show(
        m.slice(1).map((g: string | undefined) => g ?? ""), // a group that matched nothing is undefined
        `${depth}-${m.index}`,
        depth,
      ),
    );
    pos = m.index + m[0].length;
  }
  if (pos < text.length) out.push(<Plain key={`${depth}-p${pos}`} text={text.slice(pos)} />);
  return out;
}

/** A paragraph's lines, each with its inline formatting, kept on their own lines. */
function lines(text: string): ReactNode[] {
  return text.split("\n").map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {inline(line)}
    </Fragment>
  ));
}

function ListItems({ items }: { items: readonly string[] }): ReactElement {
  return (
    <>
      {items.map((item, i) => (
        <li key={i}>{inline(item)}</li>
      ))}
    </>
  );
}

function BlockView({ block }: { block: Block }): ReactElement {
  switch (block.kind) {
    case "heading":
      return <p className="coach-heading">{inline(block.text)}</p>;
    case "ul":
      return (
        <ul>
          <ListItems items={block.items} />
        </ul>
      );
    case "ol":
      return (
        <ol start={block.start}>
          <ListItems items={block.items} />
        </ol>
      );
    case "code":
      return <pre className="card-pre">{block.text}</pre>;
    case "p":
      return <p>{lines(block.text)}</p>;
  }
}

export interface CoachTextProps {
  text: string;
  /** On a board: what the answer cites and names there opens. */
  links?: CoachLinks;
  /** On a team's plan: the words an item of the plan it cites shows as. */
  words?: PlanWords;
}

/** A coach card's text, formatted; with `links`, what it cites and names on the board opens. */
export function CoachText({ text, links, words }: CoachTextProps): ReactElement {
  const blocks = useMemo(() => coachBlocks(text), [text]); // the stream renders a card again on every change
  return (
    <CoachLinksContext.Provider value={links ?? null}>
      <PlanWordsContext.Provider value={words ?? null}>
        <div className="card-text coach-text">
          {blocks.map((block, i) => (
            <BlockView key={i} block={block} />
          ))}
        </div>
      </PlanWordsContext.Provider>
    </CoachLinksContext.Provider>
  );
}

/** One line of the coach's words, with its inline formatting and what it cites: a review's observation, or its other
 * reading. On a team's plan, an item it cites shows as its words, given `words`. */
export function CoachInline({ text, words }: { text: string; words?: PlanWords }): ReactElement {
  return (
    <PlanWordsContext.Provider value={words ?? null}>{inline(text.replace(/\s+/g, " "))}</PlanWordsContext.Provider>
  );
}
