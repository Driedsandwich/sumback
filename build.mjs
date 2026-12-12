import { chmod, copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";

for (const [directory, entry] of [["./", "cli.js"], ["./mcp/", "server.js"]]) {
  const packageDirectory = new URL(directory, import.meta.url);
  const source = new URL("src/", packageDirectory);
  const output = new URL("dist/", packageDirectory);
  await mkdir(output, { recursive: true });
  for (const file of await readdir(source)) {
    if (!file.endsWith(".ts") || file.endsWith(".d.ts")) continue;
    const js = stripTypeScriptTypes(await readFile(new URL(file, source), "utf8"));
    await writeFile(new URL(file.replace(/\.ts$/, ".js"), output), js);
  }
  await chmod(fileURLToPath(new URL(entry, output)), 0o755);
}
await copyFile(new URL("./src/api.d.ts", import.meta.url), new URL("./dist/index.d.ts", import.meta.url));
