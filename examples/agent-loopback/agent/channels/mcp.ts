/** 068 FR-003. Publish only one reviewed lookup and the public skill. */
import { mcpChannel } from "eve/channels/mcp";
import { host } from "../host.js";

export default mcpChannel({
  auth: host, agent: false, route: "/desk/tools", skills: true,
  tools: {
    include: ["hours"],
    filter: ({ principal }) => principal.principalId === "reader" ? ["hours"] : [],
  },
});
