# Reading desk application contract

059 FR-001 and FR-005, 058 FR-004 through FR-006 and 062 FR-001.

The [shared scenario](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/059-agent-operations/reading-desk-v1.json) describes one public library and two authenticated readers. Run the entire sequence without resetting state. Select the conversation provider at boot. Browser input cannot select a session or change the reader.

- Serve `/` as a public article with `Cache-Control: no-cache`. Export it before and after the sequence. Its HTML, JSON and Markdown must be unchanged. Reject a mixed export containing `/desk`.
- Generate per-reader credentials only in the test host. The server issues a reader-specific CSRF token on an authorized GET of `/desk`. A missing reader is anonymous. A request to `/ask` submits only the message in JSON with the named reader's CSRF token, the canonical origin and a single fixed operation key shared across this scenario.
- Require the declared status and private, no-store responses on both private routes, including errors. A completed answer returns only the outcome and text. Compare the latest message, escaped HTML and number of committed turns through the private documents. Test both a retry and changed content under the same key.
- Each host projects the same article and operates its own private session store. A service may supply its own journal. No reader name, CSRF token, private marker or private path may be exported. A host must fail the scenario if the selected implementation cannot complete it.

The common surface is limited to the cases in version 1. This contract does not promise interchangeable databases, a public sign-in service or equivalent model behavior on arbitrary input.
