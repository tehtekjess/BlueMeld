# Environment — Enterprise Hunt team (`hunt`)

The Hunt team is Riverbend's incident-response team. It maps the whole hospital estate
(10.72.0.0/16). Import `env-hunt.csv` through **Environment → Import systems CSV**, review the
rows, then **Accept**. Then type the rest below on the Environment tabs.

The network model is **separate enclaves** (see `org.md`), so the Hunt team and the Clinical
team each keep their own copy of the shared systems (`app-ehr01`, `pacs01`, `clin-ws14`). That is
deliberate: it lets the two teams find the same ransomware from two angles.

## Subnets (Environment → Subnets)

Add each subnet. **Space** is **Blue (our network)** for all of them — this is Riverbend's own
network.

| CIDR | Name | Space | Notes |
|---|---|---|---|
| 10.72.5.0/24 | Perimeter / remote access | Blue (our network) | VPN gateway and perimeter services |
| 10.72.10.0/24 | Clinical VLAN | Blue (our network) | EHR, PACS, clinical workstations and devices |
| 10.72.20.0/24 | Server VLAN | Blue (our network) | Domain controllers, file and backup servers, jump host, hypervisor |
| 10.72.30.0/24 | Staff workstations | Blue (our network) | Corporate and HR workstations |
| 10.72.40.0/24 | Remote VPN pool | Blue (our network) | Addresses handed to VPN clients |

After the subnets are saved, every imported system should sit in blue space (they are all inside
customer subnets).

## Services (Environment → Services)

| Service | System | Port | Notes |
|---|---|---|---|
| OpenVPN / SSL VPN | rbh-vpn01 | 1194 | Remote access; MFA was not enforced for service accounts (the gap the actor used) |
| LDAP / Kerberos | dc01 | 389 | Active Directory, domain `rbh.local` (NetBIOS `RBH`) |
| SMB file shares | fs-files01 | 445 | `\\fs-files01\clinical`, `\\fs-files01\billing` |
| Veeam backup | fs-backup01 | 9392 | Nightly backups and VSS shadow copies |
| HL7 / EHR | app-ehr01 | 7001 | Electronic health record application |
| DICOM | pacs01 | 104 | Imaging |

## Trusts (Environment → Trusts)

| From | To | Kind of trust | Notes |
|---|---|---|---|
| dc01 | dc02 | Replication (same forest) | `rbh.local` domain controllers |

## Baselines (Environment → Baselines)

| System | Normal behaviour |
|---|---|
| rbh-vpn01 | Staff sign in from local ISP ranges during the working day; service accounts never sign in interactively. |
| fs-backup01 | Veeam writes backups nightly; no outbound internet traffic; `vssadmin` is only run by the backup service. |
| jump01 | Administrators RDP in from the Staff VLAN during change windows; no clear-text credential tooling. |
| app-ehr01 | DICOM and HL7 to clinical hosts only; no RDP in from workstations. |

## Noise to leave untagged or mark common

`dns-res01` (10.72.20.5) and `wsus01` (10.72.20.6) are ordinary infrastructure that appears in
many log lines. `hr-ws03` is an uninvolved workstation. A careful hunter leaves them untagged, or a
lead marks them **common** so they do not count for adjacency or the link chart.
