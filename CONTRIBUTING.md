# Contributing

1. Read [`CLAUDE.md`](CLAUDE.md) first: it describes the repository layout, the commands, the code style and the project
   rules, for people as well as for coding assistants.
2. Work is spec-first. The [Constitution](.specify/memory/constitution.md) holds the principles every change follows, and
   [`docs/specs/`](docs/specs/) holds one folder per feature. Discuss a new feature in an issue before you write its spec.
3. Base pull requests on `develop`.
4. Keep changes additive: improve in place, and do not remove features or break public APIs.
5. A change is done when it has its spec, its docs and its tests. Update the README of every package you touch.
6. Run the checks before you open a pull request:

   ```bash
   pnpm install
   pnpm build
   pnpm typecheck
   pnpm test
   pnpm build:docs    # when you change anything under docs/ or apps/docs/
   ```

   The default test suite needs no credentials. Some tests use real services when credentials are available.
   Set `EVER_TEST_CONFIG_DIR` to an empty directory to disable file-based credentials for those tests.
   When this variable is set, the helpers never search parent directories, even if the directory is missing.
   Credentials already in the process environment still count.
7. Use conventional commits: `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`.
8. When you copy or adapt content from another open-source project, add its source, licence and copyright notice to
   [`CREDITS.md`](CREDITS.md).
9. Report a security vulnerability privately, as [`SECURITY.md`](SECURITY.md) describes, never in a public issue or pull
   request.
