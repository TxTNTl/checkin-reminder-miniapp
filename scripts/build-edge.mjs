import { copyFile, mkdir } from "node:fs/promises";

const source = new URL("../apps/edge/", import.meta.url);
const output = new URL("../dist/edge/", import.meta.url);
await mkdir(output, { recursive: true });

for (const name of ["manifest.json", "entry/index.html", "entry/page.css"]) {
  await copyFile(new URL(name, source), new URL(name.split("/").at(-1), output));
}
