/** 059 FR-022. A private status indicator derived only from allowed completion metadata. */
import { sessionDataHook } from "@ever-zero/plugin-runtime-eve/hooks";
import channel from "../channels/eve.js";

export default sessionDataHook({
  channel, authenticator: "host", kind: "report", scope: "session", id: "index",
  authorize: request => request.principal === "checker",
  project: request => ({ checked: request.turn }),
  validate: value => !!value && typeof value === "object" && "checked" in value && Number.isInteger(value.checked),
});
