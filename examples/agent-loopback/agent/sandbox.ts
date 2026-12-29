/** 056 FR-004. A local shell for this fixture. No shell tools are registered. */
import { bindServiceSandbox } from "@ever-zero/plugin-runtime-eve/sandbox";

const binding = bindServiceSandbox({ backend: "just-bash", development: true, network: "unrestricted" });
export const environment = binding.environment;
export default binding.select;
