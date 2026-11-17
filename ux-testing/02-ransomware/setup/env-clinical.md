# Environment — Clinical Systems team (`clinical`)

The Clinical Systems team is a small team (one lead, one new investigator) that owns the clinical
VLAN. It does not see the rest of the estate. Import `env-clinical.csv` through
**Environment → Import systems CSV**, review, then **Accept**, then type the rest below.

Because the network model is **separate enclaves**, these are the Clinical team's own copies of the
clinical systems; the Hunt team has its own `app-ehr01`, `pacs01` and `clin-ws14`.

## Subnets (Environment → Subnets)

| CIDR | Name | Space | Notes |
|---|---|---|---|
| 10.72.10.0/24 | Clinical VLAN | Blue (our network) | Everything this team owns |

## Services (Environment → Services)

| Service | System | Port | Notes |
|---|---|---|---|
| HL7 / EHR | app-ehr01 | 7001 | Electronic health record application |
| SQL Server | ehr-db01 | 1433 | EHR database |
| DICOM | pacs01 | 104 | Imaging server |
| SMB | pacs-store01 | 445 | `\\pacs-store01\images` |

## Trusts (Environment → Trusts)

| From | To | Kind of trust | Notes |
|---|---|---|---|
| app-ehr01 | ehr-db01 | Application → database | EHR reads and writes patient records here |

## Baselines (Environment → Baselines)

| System | Normal behaviour |
|---|---|
| app-ehr01 | Serves the EHR to clinical workstations; writes to `ehr-db01`; no interactive logons. |
| pacs-store01 | Holds DICOM images; file counts grow slowly; file extensions are `.dcm`. |

## Noise

`clin-print01` (10.72.10.90) is a floor printer that appears in broadcast and print traffic. Leave
it untagged or mark it common.
