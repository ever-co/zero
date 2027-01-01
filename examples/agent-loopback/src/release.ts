/** 070 T003. The example owns this OpenFeature domain for the process lifetime. */
import { InMemoryProvider, OpenFeature } from "@openfeature/server-sdk";
import { evaluateRelease } from "@ever-zero/plugin-release-controls";
import { openFeature } from "@ever-zero/plugin-release-controls/openfeature";

const domain = "reading-desk";
const ready = OpenFeature.setProviderAndWait(domain, new InMemoryProvider({
  specialist: {
    disabled: false, variants: { enabled: true, disabled: false }, defaultVariant: "disabled",
    contextEvaluator: scope => scope.targetingKey === "cohort_a" ? "enabled" : "disabled",
  },
}));

export async function offerSpecialist(authorized: boolean, cohort: string): Promise<boolean> {
  if (!authorized) return false;
  await ready;
  const snapshot = await evaluateRelease([
    { kind: "boolean", source: "features", key: "specialist", fallback: false },
  ], { application: domain, tenant: "local", environment: "test", targetingKey: cohort },
  { features: openFeature(OpenFeature.getClient(domain)) });
  return snapshot.specialist.value;
}
