/** 068 FR-001–002. An optional agent-to-agent endpoint for the private desk. */
import { a2aChannel } from "eve/channels/a2a";
import { host } from "../host.js";

export default a2aChannel({ auth: host, route: "/desk/tasks" });
