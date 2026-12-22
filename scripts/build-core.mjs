import { readdir, readFile, unlink } from "node:fs/promises";

// After a successful tsc, retire only byte-identical T-07 declarations.
// Never clean dist wholesale: it also holds Edge output and verification evidence.
const core = new URL("../dist/core/", import.meta.url);
const previous = await readdir(core, { withFileTypes: true });
for (const name of ["messages.d.ts", "model.d.ts", "reminders.d.ts"]) {
  if (!previous.some(entry => entry.name === name && entry.isFile())) continue;
  const old = new URL(name, core);
  const current = await readFile(new URL("contracts/" + name, core));
  if ((await readFile(old)).equals(current)) await unlink(old);
}
