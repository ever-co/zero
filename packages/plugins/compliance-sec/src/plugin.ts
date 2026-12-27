/**
 * @ever-zero/compliance-sec · plugin.ts — the opt-in `@ever-zero/compliance-sec` EverPlugin entry
 * (047-compliance-sec; U2/T006). FR-001 (registers BEHIND the 039 GovernanceProvider seam; mints no
 * primitive), FR-002 (opt-in; never a default), FR-003 (edits nothing in core/039/other plugins),
 * NFR-003 (no kernel edit), Principle 9 (opt-in, least privilege, secrets by name).
 *
 * The plugin contributes the SEC controls via the framework-contribution ADAPTER
 * ({@link toFrameworkContribution}), NOT by winning a provider token: it provides NO `GovernanceProvider`
 * (the engine is always-on; no plugin WINS the governance seam, FR-001/FR-003). `provides` is therefore
 * empty — the contribution rides the kernel's existing framework placeholder. Selected by listing its
 * token in the 039 `compliance.frameworks` array (opt-in); removing the token returns cleanly to the
 * bare 039 posture.
 *
 * SEC double-quote house style.
 */

import { definePlugin } from "@ever-zero/plugin";

/**
 * The opt-in SEC compliance-framework plugin. Only `name` is required — it provides no winner-take-all
 * provider (it contributes behind the 039 seam via the adapter) and taps no lifecycle hook that would
 * make it a default. It is NEVER added to any default plugin set.
 */
export const secCompliancePlugin = definePlugin({
  name: "@ever-zero/compliance-sec",
  // No `provides`: the SEC controls are contributed BEHIND the always-on 039 governance seam through
  // the framework-contribution adapter — the plugin never WINS the GovernanceProviderRef token
  // (FR-001/FR-003). No `apply` default: selection is by the `compliance.frameworks` token (opt-in).
});
