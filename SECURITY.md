# Security Policy

## Reporting a vulnerability

If you find a security or privacy issue in **Google Account Lens** (not in Google's services themselves), please report it privately:

- Open a **GitHub Security Advisory** on this repository (*Security → Report a vulnerability*), or
- Email the maintainer listed in the repository profile.

Please do **not** open a public issue for anything that could expose users' data. Include repro steps and the extension version (from `manifest.json`). Expect an initial response within a few days; there is no bug-bounty program.

Do **not** report issues in Google's endpoints here — report those to [Google's VRP](https://bughunters.google.com/).

## Supported versions

Only the latest `main` / newest release is supported. Update before reporting.

## Security & privacy model

Understanding the design helps scope reports:

- **No backend, no telemetry.** The extension has no server. It makes requests only to Google origins, as the logged-in user, and stores nothing off-device.
- **Runs as the user.** All lookups use the user's own cookies/session and are attributable to their Google account. The extension never handles, stores, or transmits passwords or long-lived tokens.
- **API keys are public.** The keys in the source are Google's own origin-restricted **web** keys (already shipped in Google's front-end JavaScript). They are not secrets and grant nothing beyond what a logged-in browser already has.
- **Local storage only.** Search history lives in `chrome.storage.local`. It may contain personal data about looked-up accounts; it is never synced or uploaded. Removing the extension or clearing history deletes it.
- **Permissions.** `host_permissions` are limited to specific Google origins/APIs; `scripting` is used only to inject the bundled content scripts on demand; `downloads` is used only for user-initiated photo/JSON/KML saves.

## Out of scope

- Vulnerabilities in Google's own services or APIs (report to Google).
- The tool functioning as designed on **public** data — surfacing information Google already exposes is the intended behavior, not a vulnerability.
- Rate-limiting or blocking by Google.

## Responsible use

This is an OSINT tool. Misuse (unauthorized investigation, stalking, harassment, doxxing) is a **usage** problem, not a software vulnerability, and is the operator's responsibility. See the *Legal & ethical use* section of the [README](README.md).
