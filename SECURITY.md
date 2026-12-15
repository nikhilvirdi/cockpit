# Security

Cockpit treats repositories, archives and snapshots as untrusted input. The backend listens on loopback by default. GitHub acquisition accepts public HTTPS repository URLs and uses an isolated Git configuration. JavaScript and TypeScript analysis runs in a Node.js worker. A worker shares the host process's privileges.

Native analyzers run offline as an unprivileged user in a Linux container with a read-only root and source mount. The runtime bounds scratch space, output, memory, CPU, process count and execution time. Operators supply a trusted image by digest or local image ID. See [Limits and isolation](README.md#limits-and-isolation).

## Report a vulnerability

Use the repository's private vulnerability reporting feature when available. Include the affected version, the impact, and enough detail for the maintainer to reproduce the issue privately. Keep credentials, private source code and personal information out of the report.
