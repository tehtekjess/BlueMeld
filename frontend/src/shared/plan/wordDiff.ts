// What a suggested change to the working theory changes, word by word.

/** A run of words the change keeps, adds or removes, with the spaces that follow them. */
export interface DiffPart {
  text: string;
  kind: "same" | "add" | "del";
}

/** Above this many word pairs to compare, the change is shown whole, unmarked: the comparison would be slow. */
const MAX_PAIRS = 250_000;

/** The words of `text`, each with the spaces after it, so joining them gives the text back. */
function words(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [];
}

/** For each pair of positions, how many words `a` and `b` share in order from there to their ends (a longest common
 * subsequence), row by row; `at(i, j)` reads it with 0 past the ends. */
function commonFromEach(a: readonly string[], b: readonly string[]): (i: number, j: number) => number {
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  const at = (i: number, j: number): number => table[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * width + j] = same(a[i], b[j]) ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  return at;
}

function same(x: string | undefined, y: string | undefined): boolean {
  return typeof x === "string" && typeof y === "string" && x.trim() === y.trim();
}

function push(out: DiffPart[], text: string | undefined, kind: DiffPart["kind"]): void {
  if (text === undefined) return;
  const last = out[out.length - 1];
  if (last?.kind === kind) last.text += text;
  else out.push({ text, kind });
}

/** `after` against `before`, word by word: the words kept, added and removed, in order. None marked when the texts are
 * too long to compare quickly. */
export function wordDiff(before: string, after: string): DiffPart[] {
  const a = words(before);
  const b = words(after);
  if (a.length * b.length > MAX_PAIRS) return [{ text: after, kind: "same" }];
  const at = commonFromEach(a, b);
  const out: DiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(a[i], b[j])) {
      push(out, b[j], "same");
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && at(i + 1, j) >= at(i, j + 1))) push(out, a[i++], "del");
    else push(out, b[j++], "add");
  }
  return out;
}
