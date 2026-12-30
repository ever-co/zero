// 057. Verify binding names without importing any provider or loading its credentials.
// Run cargo doc --locked --all-features --no-deps for rust/agent and rust/web first.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { listHostProviders } from "../packages/plugins/catalog/src/host-providers.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const plugins = join(root, "packages/plugins");
const packages = new Map();
for (const path of [join(root, "packages/runtime"), ...readdirSync(plugins, { withFileTypes: true })
  .filter(e => e.isDirectory()).map(e => join(plugins, e.name))]) {
  if (!readdirSync(path).includes("package.json")) continue;
  const manifest = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
  packages.set(manifest.name, { path, manifest });
}

const entries = listHostProviders().flatMap(item => item.bindings);
const sources = new Map();
for (const binding of entries) {
  if (binding.host !== "typescript") continue;
  const [scope, name, ...subpath] = binding.module.split("/");
  const pkg = packages.get(scope + "/" + name);
  assert(pkg, binding.module);
  const target = subpath.length ? "./" + subpath.join("/") : ".";
  const types = (pkg.manifest.publishConfig?.exports ?? pkg.manifest.exports)?.[target]?.types;
  assert.match(types, /^\.\/dist\/.+\.d\.ts$/, binding.module);
  sources.set(binding.module, join(pkg.path, types.replace("./dist/", "src/").replace(/\.d\.ts$/, ".ts")));
}

// Read explicit named exports from checked-in entry points, including subpaths.
const program = ts.createProgram([...sources.values()], {
  noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext,
});
const checker = program.getTypeChecker();
for (const binding of entries) {
  if (binding.host === "typescript") {
    const file = program.getSourceFile(sources.get(binding.module));
    assert(file, sources.get(binding.module));
    const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(file));
    assert(exports.some(symbol => symbol.name === binding.symbol), binding.module + " / " + binding.symbol);
    continue;
  }
  const crate = join(root, "rust", binding.module.replace("ever-zero-", ""));
  const manifest = readFileSync(join(crate, "Cargo.toml"), "utf8");
  assert(manifest.includes('name = "' + binding.module + '"'), binding.module);
  if (binding.feature) {
    const features = manifest.split("[features]")[1]?.split("\n[")[0];
    assert(features?.split("\n").some(l => l.startsWith(binding.feature + " =")), binding.feature);
  }
  const target = process.env.CARGO_TARGET_DIR ? resolve(process.env.CARGO_TARGET_DIR) : join(crate, "target");
  const parts = binding.symbol.split("::");
  const symbol = parts.pop();
  const docs = join(target, "doc", binding.module.replaceAll("-", "_"));
  // Rustdoc lists an associated function on its type's page.
  if (parts.length && /^[A-Z]/.test(parts.at(-1))) {
    const type = parts.pop();
    const page = readFileSync(join(docs, ...parts, "struct." + type + ".html"), "utf8");
    assert(page.includes('id="method.' + symbol + '"'), binding.module + " / " + binding.symbol);
    continue;
  }
  const api = join(docs, ...parts);
  assert(readdirSync(api).some(name => name.endsWith("." + symbol + ".html")), binding.module + " / " + binding.symbol);
}
console.log("Verified", entries.length, "language bindings for", listHostProviders().length, "host choices.");
