# Security policy

## Supported versions

Arcove is currently a developer preview without versioned public releases. Security fixes target the latest commit on `main`.

## Reporting a vulnerability

Please do not disclose a suspected vulnerability in a public issue, discussion or pull request.

Contact the Arcove repository owner privately through an established channel. If GitHub offers **Report a vulnerability** under **Security**, use that private form.

Include as much of the following as possible.

- the affected commit and operating system
- a minimal reproduction or proof of concept
- expected and observed behavior
- possible impact, including whether a secret, project file or generated asset can cross a trust boundary
- any suggested mitigation

Do not include real API keys, account tokens, personal project files or third-party user data. Coordinate disclosure with the maintainer before sharing details.

## Security model

Arcove treats the Electron Main process as the trusted host and the Renderer, Agent output, manifests and generated workspaces as untrusted inputs. The upstream architecture is documented in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
