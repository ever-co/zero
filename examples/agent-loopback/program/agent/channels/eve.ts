import { eveChannel } from "eve/channels/eve";
import { host } from "../../../agent/host.js";

export default eveChannel({ auth: [host] });
