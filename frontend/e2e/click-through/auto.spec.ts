// The click-through with nobody there: every step of every story, done and checked as the maintainer's own run does them
// (README "The click-through"), on a server of its own.
import { startEmptyServerOn, type EmptyServer } from "../emptyServer";
import { allow, expect, test } from "../fixtures";
import { clickThroughPort } from "../ports";
import { HALCYON } from "./halcyon/story";
import { Hands } from "./hands";
import { People } from "./people";
import type { Step, Story } from "./story";

const STORIES: readonly Story[] = [HALCYON];
/** What one step takes at most, as Chromium needs it. */
const STEP_MS = 30_000;

/** Whether a step's check finds everything already; one that can't read the result yet doesn't. */
function satisfied(step: Step, hands: Hands): Promise<boolean> {
  return step.check(hands).then(
    (results) => results.every((f) => f.ok),
    () => false,
  );
}

let server: EmptyServer | undefined;
let people: People | undefined;
test.afterEach(async () => {
  // the people's pages first: an open board keeps its live updates coming, and a server on its way down waits for them
  await people?.close();
  people = undefined;
  await server?.stop();
  server = undefined;
});

for (const story of STORIES)
  test(`every step of "${story.title}" does what its answer key says`, async ({ browser, browserName }) => {
    const steps = story.chapters.flatMap((c) => c.steps);
    allow(STEP_MS * (steps.length + 1));
    server = await startEmptyServerOn(clickThroughPort(browserName));
    await story.setUp(server.baseURL);
    people = new People(browser, server.baseURL, story);
    const hands = new Hands(people, false);
    for (const step of steps)
      await test.step(`${step.id}: ${step.goal}`, async () => {
        expect(await satisfied(step, hands), `${step.id}'s check needs the step done`).toBe(false);
        await hands.perform(step);
        const missing = (await step.check(hands)).filter((f) => !f.ok);
        expect(missing, `${step.id} leaves what its check looks for`).toEqual([]);
      });
    for (const p of people.all()) p.watcher.expectNone();
  });
