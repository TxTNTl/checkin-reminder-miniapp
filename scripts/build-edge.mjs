import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";

const source = new URL("../apps/edge/", import.meta.url);
const output = new URL("../dist/edge/", import.meta.url);
for (const name of [
  "manifest.json", "entry/index.html", "entry/page.css",
  "views/calendar/style.css", "views/shifts/style.css", "views/settings/style.css",
  "worker/alert.html", "worker/alert.css", "worker/clock.png",
]) {
  const path = name.startsWith("entry/") || name === "manifest.json"
    ? name.split("/").at(-1) : "apps/edge/" + name;
  const target = new URL(path, output);
  await mkdir(new URL(".", target), { recursive: true });
  const input = new URL(name, source);
  if (name === "views/calendar/style.css") {
    // Keep the preview's inline illustration local under MV3's self-only CSP.
    const css = await readFile(input, "utf8");
    const image = css.match(/url\("data:image\/svg\+xml,([^"]+)"\)/);
    if (!image) throw Error("Missing calendar illustration");
    await writeFile(new URL("hills.svg", target), decodeURIComponent(image[1]));
    await writeFile(target, css.replace(image[0], 'url("hills.svg")'));
  } else await copyFile(input, target);
}
