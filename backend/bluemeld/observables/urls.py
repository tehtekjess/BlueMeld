"""URL observables: the form a `url` value is stored in, and the host one names.

`taxonomy.normalize` writes a URL in its stored form with `url_text`; a URL event endpoint resolves
to a system by `url_host` (`environment/systems.py`). Both read a value already refanged and
trimmed (`taxonomy.clean_selection`).
"""

from __future__ import annotations

import re
from typing import Final

# scheme://[user@]host[:port] and the rest. The host ends at the path, the query or the fragment;
# the user info at the last @ before it.
URL_PARTS: Final = re.compile(r"([A-Za-z][A-Za-z0-9+.-]*://)([^/?#]*@)?([^/?#]+)(.*)", re.S)
HOST_END: Final = re.compile(r"[/?#]")
USER_SEP: Final = "@"
PORT_SEP: Final = ":"
LABEL_SEP: Final = "."
IPV6_OPEN: Final = "["
IPV6_CLOSE: Final = "]"


def url_text(v: str) -> str:
    """The scheme and host in lower case; the user info, path, query and fragment as written."""
    m = URL_PARTS.fullmatch(v)
    if not m:
        return v
    scheme, user, host, rest = m.groups()
    return f"{scheme.lower()}{user or ''}{host.lower()}{rest}"


def url_host(v: str) -> str:
    """The host a URL names, in lower case, without its user info, port, path, query or fragment
    (`https://user@Evil.Example:8443/x?y` names `evil.example`). A value without a scheme is read
    from its start."""
    m = URL_PARTS.fullmatch(v)
    hostport = m.group(3) if m else HOST_END.split(v, maxsplit=1)[0].rsplit(USER_SEP, 1)[-1]
    if hostport.startswith(IPV6_OPEN):  # an IPv6 literal: [2001:db8::1]:443
        return hostport[1:].split(IPV6_CLOSE, 1)[0].lower()
    host = hostport.rsplit(PORT_SEP, 1)[0] if hostport.count(PORT_SEP) == 1 else hostport
    return host.lower().rstrip(LABEL_SEP)
