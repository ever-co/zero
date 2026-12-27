/**
 * T029 (053-plugin-management) — the GENERIC per-plugin options bridge for the CLI host
 * (FR-009/FR-017; census GAP 4). The kernel never opens ever.yml (Principle 1); the CLI (the
 * HOST) projects the parsed doc's `plugins.<name>.options` blocks — plus the top-level
 * `<package-name>:` back-compat alias — into `KernelOptions.pluginOptions[<name>]` for EVERY
 * plugin uniformly, generalizing the former eve-only threading (`./eve-options.ts`, which stays
 * for the `eve:` short-alias). The kernel then validates each `pluginOptions[name]` against that
 * plugin's `manifest.configSchema` BEFORE importing the module (`validateForLoad`), so a
 * misconfigured block degrades that one plugin — never boots a broken kernel (FR-017).
 *
 * ONE implementation (FR-025/NFR-006): this module is a thin re-export of
 * `@ever-zero/plugin-admin`'s bridge — the same function the admin surface and the platform consume.
 *
 * ever-zero-cli · apps/cli/src/config/plugin-options.ts
 */

export {
  pluginOptionsFromEverYml as genericPluginOptionsFromEverYml,
  PLUGIN_OPTIONS_PATH,
} from "@ever-zero/plugin-admin";
