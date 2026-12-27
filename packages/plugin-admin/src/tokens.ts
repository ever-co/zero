/**
 * PluginAdminProviderRef — the swappable token the plugin-admin surface resolves behind
 * (053-plugin-management FR-023, NFR-005; Constitution Principle 8).
 *
 * Exactly one impl wins per resolution scope (§32): the CREDS-FREE local-filesystem default
 * (`createLocalPluginAdmin`, provided by the dashboard plugin) or a hosted impl — interchangeable
 * without touching the dashboard page, the CLI verbs, or the enumerator. Minted identically to
 * every existing `*ProviderRef` (provider refs end in `Ref`, CLAUDE.md naming).
 */

import { defineToken, type ProviderRef } from '@ever-zero/plugin';
import type { PluginAdminProvider } from './types.js';

/** The one token the admin provider binds under (`ever.plugin-admin`). */
export const PluginAdminProviderRef: ProviderRef<PluginAdminProvider> =
  defineToken<PluginAdminProvider>('ever.plugin-admin');
