import { exportGuide } from "./app.js";
import { listen } from "./server.js";

if (process.argv[2] === "export") {
  process.stdout.write(JSON.stringify(await exportGuide(), null, 2) + "\n");
} else {
  const server = await listen(4173);
  console.log("Lake field guide at " + server.origin);
  process.once("SIGINT", () => void server.close());
  process.once("SIGTERM", () => void server.close());
}
