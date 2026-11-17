# Finance & Admin — Environment tabs

After accepting `env-finadmin.csv` (20 systems), type the following on the Environment tabs.

## Subnets (Environment → Subnets → Add subnet)

| CIDR | Name | Space | Notes |
|---|---|---|---|
| `10.88.20.0/24` | Finance offices | Blue (our network) | Staff workstations |
| `10.88.21.0/24` | Admin servers | Blue (our network) | ERP, SQL, payroll, backup |

## Services (Environment → Services → Add service)

| Service | System | Port | Notes |
|---|---|---|---|
| ERP web | SRV-FINA-ERP | 443 | Finance ERP front end |
| SQL | SRV-FINA-SQL | 1433 | ERP database |
| SMB backup | NAS-FINA-01 | 445 | Nightly backup target |

## Trusts (Environment → Trusts → Add trust)

| From | To | Kind of trust | Notes |
|---|---|---|---|
| SRV-FINA-ERP | SRV-FINA-SQL | Service account to the database | ERP reads/writes the database |
| SRV-FINA-APP | NAS-FINA-01 | Writes nightly backup over SMB | 445 |
| WKS-FINA-03 | SRV-FINA-ERP | ERP client | Finance clerks |

## Baselines (Environment → Baselines → Add baseline)

| System | Normal behaviour |
|---|---|
| SRV-FINA-SQL | Accepts SQL from SRV-FINA-ERP only. No inbound SMB from workstations. |
| NAS-FINA-01 | Receives SMB from SRV-FINA-APP nightly. No interactive logons. |
| WKS-FINA-03 | ERP client, Office, email. No admin shares to servers. |

The worm reaches Finance & Admin over SMB from the shared file server **FS-CORE-01** (in the COP), landing on **WKS-FINA-03** first, then the admin servers. The baselines above make the inbound SMB to SRV-FINA-SQL and NAS-FINA-01 anomalous.
