/** Secret providers are authoritative, including an explicit miss. */
import type { HostedOptions } from "./index.js";

export type CredentialSource = Pick<HostedOptions, "env" | "secrets">;

export async function resolveCredential(source: CredentialSource, name: string) {
  return source.secrets ? source.secrets.get(name) : (source.env ?? process.env)[name];
}
