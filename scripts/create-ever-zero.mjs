// Local workspace exports point at TypeScript. Load them using the root dev dependency
// and keep the caller's working directory for data projects outside the checkout.
import "tsx";
import { fileURLToPath } from "node:url";

// The scaffolder dispatches its CLI only when argv[1] names its entry module.
process.argv[1] = fileURLToPath(new URL("../apps/create-ever-zero/dist/bin.js", import.meta.url));
await import("../apps/create-ever-zero/dist/bin.js");
