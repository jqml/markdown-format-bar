import * as fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";

const { values: { vault, enable } } = parseArgs({
  options: { vault: { type: "string" }, enable: { type: "boolean" } }
});
if (!vault) throw new Error("Specify --vault <path> [--enable]");
const root = await fs.realpath(vault);
if (path.basename(root).toLowerCase() === "obsidian pro") throw new Error("Protected vault");
const id = "markdown-format-bar";
const config = path.join(root, ".obsidian");
const plugins = path.join(config, "plugins");
const target = path.join(plugins, id);
const enabledFile = path.join(config, "community-plugins.json");
const assets = ["main.js", "styles.css", "manifest.json"];
const source = path.resolve(import.meta.dirname, "..");

async function check(file, directory = false) {
  const stat = await fs.lstat(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!stat) return false;
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error("Unsafe path: " + file);
  return true;
}

if (!await check(config, true)) throw new Error("Expected an existing Obsidian vault");
await check(plugins, true);
const existing = await check(target, true);
for (const name of assets) {
  if (!await check(path.join(source, name))) throw new Error("Missing " + name);
  await check(path.join(target, name));
}
const read = async file => JSON.parse(await fs.readFile(file, "utf8"));
for (const dir of existing ? [source, target] : [source]) {
  if ((await read(path.join(dir, "manifest.json"))).id !== id) throw new Error("Unexpected plugin ID");
}
const hasList = enable && await check(enabledFile);
const list = hasList ? await read(enabledFile) : [];
if (!Array.isArray(list) || list.some(item => typeof item !== "string")) throw new Error("Invalid plugin list");
if (existing || hasList) {
  const backup = await fs.mkdtemp("/tmp/markdown-format-bar-");
  if (existing) await fs.cp(target, path.join(backup, id), { recursive: true, verbatimSymlinks: true });
  if (hasList) await fs.copyFile(enabledFile, path.join(backup, "community-plugins.json"));
  process.stdout.write("Backup: " + backup + "\n");
}
async function replace(file, data) {
  const temp = file + "." + randomUUID();
  await fs.writeFile(temp, data, { flag: "wx" });
  try { await fs.rename(temp, file); }
  finally { await fs.rm(temp, { force: true }); }
}
await fs.mkdir(target, { recursive: true });
for (const name of assets) await replace(path.join(target, name), await fs.readFile(path.join(source, name)));
if (enable && !list.includes(id)) await replace(enabledFile, JSON.stringify([...list, id], null, 2) + "\n");
process.stdout.write("Installed in " + target + "\n");
