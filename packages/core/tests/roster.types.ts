import type { editRoster, RosterError } from "../calendar/roster/index.js";

const full = { code: "IN_USE", referenceCount: 2, nearestDate: "2026-12-18" } as const;
export const valid: RosterError = full;
const { nearestDate, referenceCount, code } = full;
// @ts-expect-error DEF-0704: omitting only referenceCount must fail at the public return type.
export const noCount: ReturnType<typeof editRoster> = { code, nearestDate };
// @ts-expect-error DEF-0704: omitting only nearestDate must fail at the public return type.
export const noDate: ReturnType<typeof editRoster> = { code, referenceCount };
