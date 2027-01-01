/** 059 FR-018. Only the local checker can ask for one extra verification turn. */
import { followUpHook } from "@ever-zero/plugin-runtime-eve/hooks";
import channel from "../channels/eve.js";

export default followUpHook({
  channel, authenticator: "host", throughTurn: 2,
  message: "verify-reference-index",
  authorize: request => request.principal === "checker" && request.turn === 1,
});
