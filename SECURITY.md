# Security

Cockpit treats repositories, archives and snapshots as untrusted input. The backend listens on loopback by default. See [Limits and isolation](README.md#limits-and-isolation) for how local and native analysis run.

## Supported versions

Until the first tagged release, security fixes apply to the current revision on the main branch. After the first tagged release, fixes apply to the latest stable release. Older revisions and releases are unsupported.

## Report a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/nikhilvirdi/cockpit/security/advisories/new) when available, or email [nkvir2468@gmail.com](mailto:nkvir2468@gmail.com).

Include the affected version or commit, the operating system and Cockpit configuration relevant to the issue, what happened, and the observed or potential impact. A minimal example and redacted logs help identify the issue. Keep credentials, private source code, and personal information out of the report.
