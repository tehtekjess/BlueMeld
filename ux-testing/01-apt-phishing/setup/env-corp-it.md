# Corporate IT environment (what to type on the Environment screens)

Import `env-corp-it.csv` first (8 systems). Then enter the following on the Environment tabs. All of
Corporate IT's own space is blue; the documentation ranges the attacker uses stay grey.

## Subnets (Environment -> Subnets -> Add subnet)

| CIDR | Name | Space | Notes |
|---|---|---|---|
| 172.22.10.0/24 | Corporate workstations | **Blue (our network)** | Finance, HR, general office endpoints |
| 172.22.20.0/24 | Corporate servers | **Blue (our network)** | DC, mail, file, proxy, virtualization |

After adding both, every imported system should re-band to **blue** (they all sit in these
subnets). Confirm on the Systems tab.

## Services (Environment -> Services -> Add service)

| Service | System | Port | Notes |
|---|---|---|---|
| SMTP inbound | MAIL-GW-01 | 25 | Internet-facing mail gateway |
| Forward proxy | PROXY-01 | 3128 | All workstation web egress goes through it |
| Internal DNS | RESOLVER-01 | 53 | Recursive resolver; noise in most logs |
| LDAP / Kerberos | DC01 | 389 / 88 | Primary domain controller for halcyon.test |

## Trusts (Environment -> Trusts -> Add trust)

| From | To | Kind of trust | Notes |
|---|---|---|---|
| halcyon.test (Corporate) | portops.halcyon.test | forest trust (two-way) | Corporate and Port Operations share a forest; this is how a Corporate credential reaches Port Operations |

## Baselines (Environment -> Baselines -> Add baseline)

| System | Normal behaviour |
|---|---|
| WKS-CORP-14 | Finance analyst workstation; talks to MAIL-GW-01, PROXY-01, FILE-CORP-02, DC01. No direct outbound internet except through PROXY-01. No PowerShell with encoded commands. |
| DC01 | Serves LDAP/Kerberos/DNS. 4769 service-ticket requests are routine, but not dozens for one service account from a single workstation in minutes. |
| PROXY-01 | Sees every workstation's web traffic; a brand-new external domain with steady 60-second small POST/GET is not normal. |

Noise to expect (leave untagged; a lead marks it **common** if it gets tagged): `PROXY-01` /
172.22.20.60 and `DC01` / 172.22.20.10, which show up in the workstation's live connection list.
Names under `halcyon.test` are this organization's machines (it is set as an internal DNS domain in
`org.md`), so `wks-corp-14.halcyon.test` lands on WKS-CORP-14.
