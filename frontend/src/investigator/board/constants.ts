// Values shared across the investigation board.

/** The platforms a query or an Ask Gold question can be about. */
export const PLATFORMS: readonly string[] = [
  "Splunk",
  "Elastic",
  "Security Onion",
  "Sentinel",
  "CrowdStrike",
  "Defender",
  "Active Directory",
  "pfSense",
  "Other",
];

/** How often a card's edit lock is renewed while it is being written or edited: the server lets a lock lapse 30 s
 * after its last renewal, and a save after that begins another editing session (SPEC 2.2). */
export const LOCK_RENEW_MS = 20_000;

/** What the file picker offers for evidence: screenshots, logs, captures, mail, PDFs. */
export const FILE_ACCEPT = "image/*,.log,.txt,.csv,.json,.pcap,.pcapng,.evtx,.eml,.pdf";
