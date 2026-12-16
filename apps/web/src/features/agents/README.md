# Owner workspace

[Dashboard](dashboard.tsx) displays agent profile data and activity. [Controls](controls.tsx) handles owner operations. [Review](review.tsx) presents the approval inbox and outcomes. The [workspace](../../app/platform/workspace.tsx) composes these views. Keep authorization in the API.

The [Docker browser check](../../../test/docker-owner.mjs) exercises a disposable owner, passkey registration and sign-in, managed agent creation and passkey removal.
