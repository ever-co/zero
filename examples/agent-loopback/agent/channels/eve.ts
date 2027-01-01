/** 056, 059. Only fixture principals can access the private service. */
import { eveChannel } from "eve/channels/eve";
import { host } from "../host.js";

export default eveChannel({ auth: [host] });
