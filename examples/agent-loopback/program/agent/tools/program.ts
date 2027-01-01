import { workflow } from "eve/tools/workflow";
import { serviceProgramOptions } from "@ever-zero/plugin-runtime-eve/programs";
import { inventory } from "../../inventory.js";

export default workflow(serviceProgramOptions({
  mode: "catalog",
  childLimit: 1,
  program: ["ask_question", "hours", "location"],
  directOnly: ["reserved"],
}, inventory));
