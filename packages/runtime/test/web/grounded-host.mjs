/** Exercise the built TypeScript planner and HTML kit from the Rust contract test. */
import { readFileSync } from "node:fs";
import { planGroundedPage } from "../../dist/index.js";
import { project } from "../../../plugins/kit-html/dist/engine/project.js";

const { brief, layout } = JSON.parse(readFileSync(new URL("./grounded-v1.json", import.meta.url), "utf8"));
let request;
const result = await planGroundedPage(brief, { planner: async input => {
  request = input;
  return layout;
} });
process.stdout.write(JSON.stringify({
  ...request,
  layout: result.layout,
  html: project(result.plan, "human-html").body,
  markdown: project(result.plan, "agent-markdown").body,
  json: project(result.plan, "agent-json").body,
}));
