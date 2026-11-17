# Port Operations environment (what to type on the Environment screens)

Import `env-port-ops.csv` first (7 systems). Then enter the following. Port Operations runs an IT
segment and a separate OT/ICS segment; both are the team's own blue space.

## Subnets (Environment -> Subnets -> Add subnet)

| CIDR | Name | Space | Notes |
|---|---|---|---|
| 172.22.30.0/24 | Port IT | **Blue (our network)** | Port DC, logistics file server, operator workstations |
| 172.22.40.0/24 | OT / ICS segment | **Blue (our network)** | Jump host, berth HMIs, crane PLCs, OT core switch |

After adding both, the imported systems re-band to **blue**. The OT segment is the crown jewels:
its criticality is set to `critical` in the CSV.

## Services (Environment -> Services -> Add service)

| Service | System | Port | Notes |
|---|---|---|---|
| SMB file shares | FS-PORT-03 | 445 | Logistics manifests; the Logistics$ share |
| SSH jump | JUMP-OT-01 | 22 | The only sanctioned path from IT into the OT segment |
| LDAP / Kerberos | DC-PORT-01 | 389 / 88 | Port domain controller |

## Trusts (Environment -> Trusts -> Add trust)

| From | To | Kind of trust | Notes |
|---|---|---|---|
| portops.halcyon.test | halcyon.test (Corporate) | forest trust (two-way) | The forest trust that let a Corporate-stolen credential authenticate here |
| JUMP-OT-01 | OT segment (172.22.40.0/24) | administrative | The jump host is the chokepoint into OT; watch anything that reaches it |

## Baselines (Environment -> Baselines -> Add baseline)

| System | Normal behaviour |
|---|---|
| FS-PORT-03 | Serves manifests over SMB to port operators. WmiPrvSE spawning cmd and a 7-Zip archive of the share is not normal. No direct internet. |
| JUMP-OT-01 | Linux jump host. Interactive SSH from the IT segment by named operators only; `svc-replication` should never log in here. No outbound HTTPS to the internet. |
| HMI-BERTH-7 / PLC-CRANE-3 | OT devices; talk only to JUMP-OT-01 and each other. Any internet contact is an incident. |

Noise to expect (leave untagged; a lead marks it **common** if it gets tagged): `DC-PORT-01` /
172.22.30.10, which shows up as the jump host's DNS server in the Zeek connection log. Names under
`halcyon.test` (such as `fs-port-03.halcyon.test`) are this organization's machines.
