"""What load_test.py reads from the machine while it runs: the app container's memory (`docker
stats`) and the machine's free memory, without blocking the driver's event loop."""

from __future__ import annotations

import asyncio
import os
import re
import shutil
from pathlib import Path
from typing import Final

DOCKER: Final = shutil.which("docker") or "docker"
POWERSHELL: Final = shutil.which("powershell") or "powershell"
COMMAND_TIMEOUT_SECONDS: Final = 30
UNITS: Final = {
    "B": 1 / 1024 / 1024,
    "KIB": 1 / 1024,
    "MIB": 1.0,
    "GIB": 1024.0,
    "KB": 1 / 1000,
    "MB": 1.0,
    "GB": 1000.0,
}
_USAGE: Final = re.compile(r"([\d.]+)\s*([KMG]?i?B)", re.IGNORECASE)
MEMINFO: Final = Path("/proc/meminfo")
KB_PER_GB: Final = 1024 * 1024
WINDOWS: Final = "nt"  # os.name on Windows
MEM_AVAILABLE: Final = "MemAvailable:"


async def _output(*command: str) -> str | None:
    """What `command` prints, or None when it fails or takes too long."""
    try:
        proc = await asyncio.create_subprocess_exec(
            *command, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL
        )
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=COMMAND_TIMEOUT_SECONDS)
    except OSError:  # no such command, or it took too long (TimeoutError is an OSError)
        return None
    return out.decode(errors="replace").strip() if proc.returncode == 0 else None


async def container_id(project: str, service: str = "app") -> str | None:
    """The id of the Compose project's container for `service`, if it runs."""
    out = await _output(DOCKER, "compose", "-p", project, "ps", "-q", service)
    return out.split()[0] if out else None


def parse_usage(text: str) -> float | None:
    """The memory in use, in MB, from `docker stats`' "123.4MiB / 31.2GiB"."""
    m = _USAGE.search(text)
    if not m:
        return None
    return float(m.group(1)) * UNITS.get(m.group(2).upper(), 1.0)


async def memory_mb(container: str) -> float | None:
    """The container's memory in use, in MB."""
    out = await _output(DOCKER, "stats", "--no-stream", "--format", "{{.MemUsage}}", container)
    return parse_usage(out) if out else None


async def free_memory_gb() -> float | None:
    """The machine's free memory in GB (Windows: free physical memory; Linux: MemAvailable)."""
    if os.name == WINDOWS:
        out = await _output(
            POWERSHELL, "-NoProfile", "-Command", "(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory"
        )
        return int(out) / KB_PER_GB if out and out.isdigit() else None
    if MEMINFO.exists():
        for line in MEMINFO.read_text(encoding="utf-8").splitlines():
            if line.startswith(MEM_AVAILABLE):
                return int(line.split()[1]) / KB_PER_GB
    return None
