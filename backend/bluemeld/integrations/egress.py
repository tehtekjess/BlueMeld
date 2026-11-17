"""Outbound HTTP to addresses people type (webhook URLs): public addresses only.

An admin can point a webhook anywhere, so without a check a delivery could reach the server's own
loopback, the private network behind it, or a cloud metadata service (169.254.169.254) — a
server-side request forgery. `PublicTransport` resolves each host itself and connects only when
every address it resolves to is public, and then to the address it checked, so DNS can't answer
differently between the check and the connection. It checks every connection, so a redirect
(which deliveries never follow anyway) or a reused URL is checked too. An operator whose chat
server is on a private network sets `BLUEMELD_WEBHOOK_ALLOW_PRIVATE`.
"""

from __future__ import annotations

import ipaddress
import socket
from collections.abc import Callable, Iterable, Sequence
from typing import Final

import httpcore
import httpx

# host, port -> every address the host resolves to.
Resolver = Callable[[str, int], Sequence[str]]
IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address
# The well-known NAT64 prefix (RFC 6052): its last 32 bits are an IPv4 address.
NAT64_PREFIX: Final = ipaddress.IPv6Network("64:ff9b::/96")
IPV4_BITS: Final = 32
IPV4_MASK: Final = (1 << IPV4_BITS) - 1


class BlockedAddressError(httpcore.ConnectError):
    """A webhook's host is, or resolves to, an address that is not public.

    It is an `httpcore.ConnectError`, so httpx reports it as `httpx.ConnectError` and the
    delivery records it like any other failure to connect.
    """


def resolve_host(host: str, port: int) -> list[str]:
    """Every address `host` resolves to, for a TCP connection to `port`."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        return []
    return [str(info[4][0]) for info in infos]


def _embedded_ipv4(ip: ipaddress.IPv6Address) -> list[ipaddress.IPv4Address]:
    """The IPv4 addresses an IPv6 address carries (mapped, 6to4, NAT64), which it may reach."""
    embedded = [a for a in (ip.ipv4_mapped, ip.sixtofour) if a is not None]
    if ip in NAT64_PREFIX:
        embedded.append(ipaddress.IPv4Address(int(ip) & IPV4_MASK))
    return embedded


def is_public(ip: IPAddress) -> bool:
    """Whether `ip` is a public unicast address, and so is any IPv4 address inside it."""
    if not ip.is_global or ip.is_multicast:
        return False
    return all(is_public(a) for a in _embedded_ipv4(ip)) if isinstance(ip, ipaddress.IPv6Address) else True


def public_address(host: str, port: int, *, resolve: Resolver = resolve_host) -> str:
    """The address to connect to for `host`: its first, once every address it has is public.

    Raises:
        BlockedAddressError: The host doesn't resolve, or one of its addresses is not public.
    """
    addresses = list(resolve(host, port))
    if not addresses:
        raise BlockedAddressError(f"{host} does not resolve to an address")
    for address in addresses:
        if not is_public(ipaddress.ip_address(address.split("%", 1)[0])):  # drop an IPv6 zone
            raise BlockedAddressError(
                f"{host} resolves to {address}, which is not a public address; BlueMeld delivers webhooks "
                "only to public addresses unless BLUEMELD_WEBHOOK_ALLOW_PRIVATE is set"
            )
    return addresses[0]


class _PublicOnlyBackend(httpcore.SyncBackend):
    """Opens TCP connections only to public addresses, connecting to the address it checked."""

    def __init__(self, resolve: Resolver) -> None:
        self.resolve = resolve

    def connect_tcp(  # pylint: disable=too-many-positional-arguments  # httpcore's NetworkBackend signature
        self,
        host: str,
        port: int,
        timeout: float | None = None,
        local_address: str | None = None,
        socket_options: Iterable[httpcore.SOCKET_OPTION] | None = None,
    ) -> httpcore.NetworkStream:
        address = public_address(host, port, resolve=self.resolve)
        # TLS still checks the certificate against `host`: httpcore takes the name from the URL.
        return super().connect_tcp(
            address, port, timeout=timeout, local_address=local_address, socket_options=socket_options
        )


class PublicTransport(httpx.HTTPTransport):
    """An httpx transport that connects only to public addresses (see the module docstring)."""

    def __init__(self, resolve: Resolver = resolve_host) -> None:
        super().__init__()
        self._pool = httpcore.ConnectionPool(
            ssl_context=httpx.create_ssl_context(), network_backend=_PublicOnlyBackend(resolve)
        )
