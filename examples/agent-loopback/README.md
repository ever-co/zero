# Local service round trip

This example runs the optional Eve provider on loopback with the real CLI, session client, local workflow store and an AI SDK test model. The only caller uses a random bearer generated in memory for the lifetime of the process. No hosted credentials or deployed services are needed.

After installing workspace dependencies and building the framework, reserve port 43117 and run the following command from the repository root.

```sh
pnpm --filter @ever-zero-example/agent-loopback start
```

The check builds its own service project, opens and resumes a conversation, reads an accepted delivery without resending the message, closes it and requests a separate structured plan. Temporary service output remains in this example's ignored build directories. Run one copy at a time.

The local channel identifies one test principal. For a multi-user host, bind each session to its authenticated owner and authorize each operation. The local shell is for this controlled fixture and supplies no network isolation. See the [provider guide](../../docs/integrations/runtime-eve.md) and [application action](../../docs/specs/059-agent-operations/application.md).

The conversation sends an inline text note. A fresh handle reads back its file descriptor and checks the committed text, delivery ID and token counts reported by the deterministic model. No hosted account is needed.
