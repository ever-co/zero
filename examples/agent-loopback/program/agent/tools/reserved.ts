import { defineTool } from "eve/tools";
import { z } from "zod";

// A harmless lookup reserved for direct calls. No account or real operation.
export default defineTool({
  description: "Check the local reader's ticket.",
  inputSchema: z.strictObject({}),
  outputSchema: z.strictObject({ ticket: z.string() }),
  async execute() { return { ticket: "reading-64" }; },
});
