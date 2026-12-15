# Security policy

BlueMeld holds incident evidence, so we take its security seriously. Thank you for helping keep it safe.

## Reporting a vulnerability

Report security problems privately. Don't open a public issue, pull request or discussion about them.

- **Email** bluemeld@zeitwerks.com, or
- **on GitHub,** use **Report a vulnerability** on the repository's **Security** tab.

Please include:
- the version or commit you tested, and the part affected: the API, the browser app, the `bluemeld` CLI, or the Docker and Compose files;
- the steps to reproduce it, or a proof of concept;
- what an attacker could do with it, and what they would need first (an account, a role, network access);
- whether it is already public.

**What happens next.** We'll confirm we have your report, tell you whether we can reproduce it, and keep you informed until it is fixed. Please give us reasonable time to release a fix before you disclose the problem, and we'll agree a disclosure date with you. If you'd like, we'll credit you when the fix is released.

## Testing

Test only against a deployment you run yourself, such as the demo ([README, "Try the demo"](README.md#try-the-demo)). Don't test against anyone else's deployment, and don't access, change or destroy other people's data.

## Supported versions

Until 1.0, security fixes go into the newest release only, now **0.4**. A fix comes out as a new release (0.4.1, say), listed in [CHANGELOG.md](CHANGELOG.md) with what it fixes. Upgrade to it as soon as you can: back up, check out its tag (`v0.4.1`), and run `docker compose pull` and `docker compose up -d`. Code on `dev` that is not yet in a release is not supported.

## Securing your deployment

The [README](README.md#set-up-your-organization) and the operator's guide ([docs/user-guide.md](docs/user-guide.md)) give the full setup. The essentials:

- **Put TLS in front of the app** (Caddy, nginx or a load balancer), and set `BLUEMELD_COOKIE_SECURE=true`.
- **Keep the app's port off the network,** so people reach it only through the proxy. Docker publishes a port on every interface, past host firewalls such as ufw. With the proxy on the same machine, set `BLUEMELD_PORT=127.0.0.1:8000` and `FORWARDED_ALLOW_IPS=*`. With the proxy elsewhere, set `FORWARDED_ALLOW_IPS` to the address the app sees it connect from.
- **Change every secret in `.env`** that `.env.example` sets, and keep `.env` out of version control.
- **Never seed the demo on a real deployment.** Every demo account has the same published password, so leave `BLUEMELD_DEMO_MODE` set to `false`.
- **Check the image came from this repository:** `gh attestation verify oci://ghcr.io/tehtekjess/bluemeld:<version> --repo tehtekjess/BlueMeld` checks GitHub's signed record of the commit and workflow that built it.
- **Upgrade to each release.** Its image is checked for known vulnerabilities when it is built. Between releases, `docker compose build --pull --no-cache` and `docker compose up -d` rebuild it from the release's source with the newest fixes in its base image.
