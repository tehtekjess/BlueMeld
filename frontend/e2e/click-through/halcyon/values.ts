// The values of story 1 that more than one chapter looks for, and the evidence files the hunters are handed.
import { readEvidence, type Evidence } from "../evidence";
import { FOLDER } from "./setUp";

export const FIRST_TITLE = "Phishing email with an ISO attachment, sent to finance";
export const HOST = "WKS-CORP-14";
export const LURE = "maritime-logistics-portal.example";
export const RELAY = "192.0.2.77";
export const C2 = "cdn.vessel-tracking.example";
export const C2_IP = "203.0.113.50";
export const C2_IPV6 = "2001:db8:4f::50";
export const FALLBACK = "sync.port-authority-updates.example";
export const FALLBACK_IP = "198.51.100.23";
export const JA3 = "9e420aa60d9101fa1a916d30fe92781d";
export const LOADER = "svchost-helper.exe";
export const LOADER_SHA = "a77ed3139149a9357b57fe20f9533789f82571d7b18eb87df52c231703025207";
export const LOADER_MD5 = "db0b32df282cc1b5c50032223c0dacae";
export const ISO_SHA = "e3c8a000672b4977de8af1988fd83cb2b78d41bf40231dad737e52b042b67745";
export const BEACON_SHA = "c6c32132885c6e6141cd95e78e349915666554aa7c77b893d2b16faec3ef3900";
export const RUN_KEY = "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const NULL_SHA1 = "0000000000000000000000000000000000000000";
export const PROXY = "172.22.20.60";
export const DC = "172.22.20.10";

export const FILE_SERVER = "FS-PORT-03";
export const JUMP_HOST = "JUMP-OT-01";
/** The stolen account, as a log that gives its domain writes it. */
export const STOLEN = "HALCYON\\svc-replication";
export const EXFIL = "updates.blue-anchor-cargo.example";
export const EXFIL_IP = "198.51.100.77";

export const BOARD_SCREEN = "Investigation page (the board) — `/app/w/:wsId/i/:invId`";
export const ADD = "Quick-action bar";

/** What a hunter was handed: one of their team's artifact files. */
export const handed = (file: string): Evidence => readEvidence(FOLDER, `corp-it/${file}`);
export const handedToPort = (file: string): Evidence => readEvidence(FOLDER, `port-ops/${file}`);
