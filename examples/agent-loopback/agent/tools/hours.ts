/** 068 FR-003. Read-only fixture with no side effects or external calls. */
import { defineTool } from "eve/tools";
import { z } from "zod";

export default defineTool({
  description: "Return the public opening time for one library space.",
  inputSchema: z.strictObject({ room: z.enum(["garden", "reading"]).describe("Library space") }),
  async execute({ room }) {
    return { opens: room === "reading" ? "09:00" : "10:00" };
  },
});
