# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues, discussions, or pull requests.

Use the [private vulnerability report form](https://github.com/Samarth208P/onleash/security/advisories/new). If the form is unavailable, keep the details private until the reporting channel is restored. Flag active exploitation or exposed credentials at the top of the private report.

Include the following information in your report.

- A description of the vulnerability and its potential impact
- Starting permissions, steps to reproduce, expected behavior and actual results
- Affected revision, files, endpoints or smart contracts, including the network for onchain issues
- Only the redacted logs or screenshots needed to explain the impact

Use synthetic examples in a local environment or chain fork with accounts and data you control. Avoid disrupting services or moving real funds. If you encounter another person's credentials or data, stop testing and report the exposure privately without copying the material.

We will acknowledge reports as soon as possible and coordinate a fix before public disclosure. Please wait for an agreed disclosure date or a [published advisory](https://github.com/Samarth208P/onleash/security/advisories) before sharing technical details.

## Incident response

Repository owner [@Samarth208P](https://github.com/Samarth208P) receives and triages private reports and owns escalation through recovery. Use the private form above for all incident details. The [incident runbook](docs/incident-response.md) covers containment, recovery and review.

## Scope

- Onleash web workspace (`apps/web`), receiving portal (`apps/sample-portal`), and API (`apps/api`)
- Authorization, consent, and key-custody flows (`packages/*`)
- Onchain identity and governed execution integrations (`contracts/*`, Sepolia testnet pilot)
