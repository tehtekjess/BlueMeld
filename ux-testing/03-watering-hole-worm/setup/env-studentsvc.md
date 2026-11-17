# Student Services — Environment tabs

After accepting `env-studentsvc.csv` (23 systems), type the following on the Environment tabs.

Note: the portal server is listed in the CSV by its **FQDN** `srv-stu-app-01.campus.northgate.test`, so the imported system is named by that full name. During play, the worm's SMB logs name the same machine by its **short name** `SRV-STU-APP-01`; tagging that short name makes a second system, and BlueMeld raises a **merge suggestion** ("SRV-STU-APP-01 is the short name of srv-stu-app-01.campus.northgate.test"). That is deliberate — see `answers.md`.

## Subnets (Environment → Subnets → Add subnet)

| CIDR | Name | Space | Notes |
|---|---|---|---|
| `10.88.30.0/24` | Student Services desks | Blue (our network) | Front-desk workstations, portal server |
| `10.88.31.0/24` | Student labs | Blue (our network) | Library lab PCs, enrolment VM |
| `10.88.40.0/24` | Library wifi | Blue (our network) | Kiosks and the library access point |
| `fd88:31::/64` | Student labs (IPv6) | Blue (our network) | Dual-stack lab PCs |

## Services (Environment → Services → Add service)

| Service | System | Port | Notes |
|---|---|---|---|
| Student portal | srv-stu-app-01.campus.northgate.test | 443 | Enrolment and records |
| Enrolment service | VM-STU-ENROL | 8443 | Back-end for the portal |
| SMB | KIOSK-STU-01 | 445 | Self-service kiosk, library wifi |

## Trusts (Environment → Trusts → Add trust)

| From | To | Kind of trust | Notes |
|---|---|---|---|
| srv-stu-app-01.campus.northgate.test | VM-STU-ENROL | Portal to enrolment back end | 8443 |
| LAB-STU-01 | srv-stu-app-01.campus.northgate.test | Portal client | Lab PCs |

## Baselines (Environment → Baselines → Add baseline)

| System | Normal behaviour |
|---|---|
| LAB-STU-03 | Shared lab PC. Students sign in with the kiosk account. USB printing only; no USB execution. |
| srv-stu-app-01.campus.northgate.test | Serves the portal on 443. No inbound SMB from lab PCs. |
| KIOSK-STU-01 | Self-service kiosk, library wifi. No SMB outward. |

The removable-media clue lands on **LAB-STU-03** (a worm copy on a student USB drive, run from Explorer). The DHCP clues come from **DHCP-CORE-01** leases on the Library wifi subnet. The worm reaches the portal server over SMB.
