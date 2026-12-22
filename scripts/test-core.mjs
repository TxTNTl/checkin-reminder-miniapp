import { execFileSync } from "node:child_process";

const suites = [
  "packages/core/calendar/date/date.test.mjs",
  "packages/core/calendar/roster/roster.test.mjs",
  "packages/core/reminders/reminders.test.mjs",
  "packages/core/tests/workflow.test.mjs",
  "packages/core/transfer/transfer.test.mjs",
];

for (const TZ of ["Asia/Shanghai", "America/Los_Angeles", "Asia/Tokyo"]) {
  console.log("Core TZ =", TZ);
  execFileSync(process.execPath, ["--test", ...suites], {
    env: { ...process.env, TZ }, stdio: "inherit",
  });
}
