import { defineTool } from "eve/tools";
import { z } from "zod";

export default defineTool({
  description: "Return the desk number for the reading room.",
  inputSchema: z.strictObject({}),
  outputSchema: z.strictObject({ desk: z.number().int() }),
  async execute() { return { desk: 17 }; },
});
