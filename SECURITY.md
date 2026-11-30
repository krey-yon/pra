# Security Policy

## Reporting a Vulnerability

Please **do not** open public GitHub issues for security vulnerabilities, leaked credentials, or privilege escalation bugs.

Instead, report vulnerabilities privately through GitHub Security Advisories on the repository:

- https://github.com/krey-yon/pra/security/advisories/new

Include:
- A clear description of the vulnerability and potential impact
- Steps to reproduce or a minimal proof of concept
- Affected files, endpoints, or configuration states

We will acknowledge reports and work on a fix before public disclosure.

## Supported Versions

Security fixes are applied to the active default/release branch (`main` / `wrap-up`). Self-hosted operators should rebuild and restart containers after pulling security updates.

## Self-Hosting Security Notes

- **Never commit secrets**: Host-owned `.env`, `.secrets/`, `.strivon/`, `.strivon-trial/`, and GitHub App `.pem` private keys must stay untracked on your server.
- **Webhook verification**: Always configure a strong `WEBHOOK_SECRET` in your GitHub App settings so incoming payloads are HMAC-verified.
- **Single-use setup links**: Bootstrap `#setup=...` links grant initial admin account creation; treat terminal setup output as sensitive until claimed.
- **HTTPS in production**: Terminate GitHub webhook traffic over TLS using the bundled Caddy setup or an upstream TLS proxy before exposing the console or webhook endpoint publicly.
