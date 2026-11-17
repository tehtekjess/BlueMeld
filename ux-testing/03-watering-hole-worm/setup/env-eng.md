# Engineering — Environment tabs

After accepting `env-eng.csv` (22 systems), type the following on the Environment tabs. Everything here is typed through the screens; nothing is imported.

## Subnets (Environment → Subnets → Add subnet)

Set **Space** to **Blue (our network)** on every row unless noted.

| CIDR | Name | Space | Notes |
|---|---|---|---|
| `10.88.10.0/24` | Engineering offices | Blue (our network) | Staff workstations |
| `10.88.11.0/24` | Engineering lab | Blue (our network) | Lab PCs, build VMs, department share |
| `fd88:10::/64` | Engineering offices (IPv6) | Blue (our network) | Dual-stack floor; lab PCs reach the share over IPv6 |

The campus uses unique-local IPv6 (`fd88::/16`, inside `fd00::/8`), which BlueMeld already bands **blue**; the IPv6 subnet names the tile so the dual-stack addresses the hunters tag from the Zeek and Falcon artifacts sit in the Engineering subnet. External IPv6 (the C2) stays in `2001:db8::/32` and bands grey.

## Services (Environment → Services → Add service)

| Service | System | Port | Notes |
|---|---|---|---|
| SMB file share | FS-ENG-01 | 445 | Department share `\\FS-ENG-01\eng$` |
| Git over HTTPS | VM-ENG-GIT | 443 | Source control |
| CI build | VM-ENG-BUILD | 8080 | Jenkins-style build server |

## Trusts (Environment → Trusts → Add trust)

| From | To | Kind of trust | Notes |
|---|---|---|---|
| VM-ENG-BUILD | FS-ENG-01 | Reads and writes the share | Build artifacts land on the share |
| WKS-ENG-07 | FS-ENG-01 | Maps the share at logon | All office workstations map `eng$` |

## Baselines (Environment → Baselines → Add baseline)

| System | Normal behaviour |
|---|---|
| WKS-ENG-07 | Browser, Office, Git client. No PowerShell to the internet. Talks to FS-ENG-01 (445) and the proxy only. |
| VM-ENG-BUILD | Outbound to the Git host and package mirrors only. Never writes to C$ of other machines. |
| FS-ENG-01 | Serves SMB to the Engineering subnets. Does not initiate SMB connections outward. |

**Patient zero for this story is WKS-ENG-07** (an engineer who read the regional news site on 2 Oct). Its baseline — "no PowerShell to the internet" — is what makes the drive-by stand out.
