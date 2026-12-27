// Local workspace exports point at TypeScript. Load them using the root dev dependency
// and keep the caller's working directory for data projects outside the checkout.
import "tsx";
await import("../apps/cli/dist/bin/run.js");
