// Story 1: an APT through a phishing email at Halcyon Maritime (ux-testing/01-apt-phishing).
import type { Story } from "../story";
import { ONE_INTRUSION } from "./oneIntrusion";
import { OPENS_THE_HUNT } from "./opensTheHunt";
import { PORT_OPERATIONS } from "./portOperations";
import { PORT_REPORTS } from "./portReports";
import { REPORTS_AND_REQUESTS } from "./reportsAndRequests";
import { FOLDER, PASSWORD, setUp } from "./setUp";

export const HALCYON: Story = {
  id: "01-apt-phishing",
  title: "An APT through a phishing email",
  password: PASSWORD,
  folder: FOLDER,
  setUp,
  cast: {
    mina: { name: "Mina Sorensen", email: "mina@halcyon.test", role: "Investigator, Corporate IT, new to the team" },
    raj: { name: "Raj Patel", email: "raj@halcyon.test", role: "Investigator, Corporate IT, experienced" },
    dana: { name: "Dana Okafor", email: "dana@halcyon.test", role: "Lead, Corporate IT" },
    aisha: { name: "Aisha Bello", email: "aisha@halcyon.test", role: "Investigator, Port Operations" },
    tomas: { name: "Tomas Reyes", email: "tomas@halcyon.test", role: "Lead, Port Operations" },
  },
  chapters: [OPENS_THE_HUNT, ONE_INTRUSION, REPORTS_AND_REQUESTS, PORT_OPERATIONS, PORT_REPORTS],
};
