# GitHub action review

Enable on both the API and worker with ONLEASH_ACTIONS_ENABLED=true. Configure ONLEASH_GITHUB_APP_ID, ONLEASH_GITHUB_INSTALLATION_ID, ONLEASH_GITHUB_ORGANIZATION_ID and ONLEASH_GITHUB_PRIVATE_KEY. Use a separate GitHub App with only selected repositories and Issues access. The organization ID must match the installation's trusted Onleash organization. This deployment supports one such binding.

Docker Compose passes the private key to the worker only. Check the [worker runbook](../../../../../docs/worker-operations.md) before enabling dispatch.

The API checks exact repository and operation permissions. Comment approval expires within five minutes. The worker reserves quota and a lease together and rechecks the grant before publication. A hidden operation marker follows the approved Markdown. After a lost response or abandoned lease, a worker looks for the exact marked body, issue and app across up to ten pages of 100 comments within the request deadline, then reads the comment back. Inconclusive results require manual review. Never submit a replacement until an owner checks GitHub.

The [integration guide](../../../../../examples/integrations/README.md) covers the local MCP pairing code, organization PKCE flow and a read and revoke example.
