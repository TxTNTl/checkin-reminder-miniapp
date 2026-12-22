// Executed in a dedicated offline MV3 Worker. Only the harness injects raw fixtures.
export async function checkOrigins() {
  const results = [];
  const day = "2026-12-18", tomorrow = "2026-12-19";
  const eight = Date.parse(day + "T08:00:00+08:00");
  const seven = eight - 3600000, twenty = eight + 12 * 3600000;
  const late = eight + 60000;
  const checkin = "checkin/" + day + "/08:00", missing = "missing/" + day;
  const at = time => new LocalStore(() => time);
  const equal = (actual, expected, label) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw Error(label + ": " + JSON.stringify({actual, expected}));
  };
  let notifications = 0;
  equal(typeof chrome.notifications, "undefined", "no extension notification API");
  registration.showNotification = () => { notifications++; throw Error("unexpected notification"); };

  const request = q => new Promise((resolve, reject) => {
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
  async function raw(fixture) {
    const db = await request(indexedDB.open("checkin-local"));
    try {
      const tx = db.transaction("snapshots", fixture ? "readwrite" : "readonly");
      const os = tx.objectStore("snapshots");
      if (fixture) os.put(fixture, "current");
      const q = os.get("current");
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      return q.result;
    } finally { db.close(); }
  }
  async function create(time = seven) {
    await request(indexedDB.deleteDatabase("checkin-local"));
    const r = await at(time).initialize("fixture");
    equal(r.code, "COMMITTED", "initialize");
    const s = r.snapshot;
    equal([s.settings.checkinFrom, s.settings.missingFrom, ...s.shifts.map(x => x.effectiveAt)],
      Array(5).fill(time), "common anchor");
    equal((await at(time).read()).snapshot, s, "initial cold read");
    return s;
  }
  function plan(s, time) {
    const p = projectPlan(s, time);
    const keys = s.records.map(r => r.key);
    const computed = computeReminders(p, keys, time);
    if (computed.code) throw Error(computed.code);
    for (const c of computed.due) equal(recheck(c, p, keys, time), c, "recheck");
    return computed;
  }
  function excluded(s, time, key, reason = "NOT_EFFECTIVE") {
    const p = plan(s, time);
    equal(p.due, [], "no due candidate");
    equal(p.excluded.find(x => x.key === key)?.reason, reason, key);
  }
  async function write(s, time, derive, final = time, expected = "COMMITTED") {
    const samples = [time, time, final];
    let calls = 0;
    const r = await new LocalStore(() => samples.shift()).commit(s, (x, trial) => {
      calls++;
      return derive(x, trial);
    });
    equal([r.code, calls], [expected, 1], "commit at " + time + " " + derive);
    const saved = (await at(final).read()).snapshot;
    if (expected === "COMMITTED") {
      equal([r.commitAt, saved.revision], [final, s.revision + 1], "commit time and revision");
      equal(saved, r.snapshot, "committed readback");
    } else {
      equal(saved, s, "unchanged snapshot, revision and ledger");
      equal(await raw(), s, "preserved original");
      equal(plan(saved, final), plan(s, final), "unchanged candidates and exclusions");
    }
    return saved;
  }
  const reject = (s, time, derive) => write(s, time, derive, time, "INVALID_STATE");
  const edit = intent => (s, time) => {
    const r = editRoster(s, intent, time);
    return r.code ? r : { shifts:r.shifts, schedules:r.schedules };
  };
  const assign = (shiftId, date = day) => edit({type:"assignDate", date, shiftId});
  const settings = patch => s => ({settings:{...s.settings, ...patch}});
  const origins = s => s.schedules[0].minutes.map(m => m.eligibleFrom);

  async function corrupt(s, time, mutate) {
    const damaged = structuredClone(s);
    mutate(damaged);
    equal(await raw(damaged), damaged, "injected original");
    let calls = 0;
    const cold = await at(time).read();
    const init = await at(time).initialize("replacement");
    const change = await at(time).commit(s, () => { calls++; return {recoveryAt:time}; });
    for (const r of [cold, init, change]) equal(r, {code:"CORRUPT"}, "no snapshot for scheduling");
    equal(calls, 0, "no reducer");
    equal(await raw(), damaged, "original including occupied keys");
  }

  let s = await write(await create(), late, assign("late"));
  excluded(s, late, checkin);
  for (const value of [0, seven-1]) {
    await corrupt(s, late, x => x.schedules[0].minutes[0].eligibleFrom = value);
    await corrupt(s, late, x => x.settings.checkinFrom = value);
  }
  for (const i of [0, 1, 2]) await corrupt(s, late, x => x.shifts[i].effectiveAt++);
  s = await create(twenty+60000);
  excluded(s, twenty+60000, missing);
  for (const value of [0, twenty+59999]) await corrupt(s, twenty+60000, x => x.settings.missingFrom = value);
  results.push("DEF-1101 cold read / initialize / commit CORRUPT, no reducer or plan, original preserved");

  s = await create();
  await reject(s, late, (x, t) => {
    const patch = assign("late")(x, t);
    patch.schedules[0].minutes[0].eligibleFrom = eight-60000;
    return patch;
  });
  s = await write(s, late, assign("late"));
  for (const value of [0, seven-1, seven, eight-60000, late+1]) {
    await reject(s, late+1, x => {
      x.schedules[0].minutes[0].eligibleFrom = value;
      return {schedules:x.schedules};
    });
  }
  excluded(s, late+1, checkin);
  results.push("DEF-1101 added / retained backfill and delayed origin INVALID_STATE, revision 1 NOT_EFFECTIVE");

  for (const [kind, due, key] of [["checkin", eight, checkin], ["missing", twenty, missing]]) {
    const enabled = kind+"Enabled", from = kind+"From";
    const toggle = (on, value) => settings({[enabled]:on, [from]:value});
    s = await create();
    if (kind === "checkin") s = await write(s, seven, assign("late"));
    await reject(s, seven, settings({[enabled]:false}));
    await reject(s, seven+10, settings({[from]:seven+10}));
    s = await write(s, seven, settings({checkinMode:"popup", popupSound:false}), seven+10);
    equal([s.settings.missingFrom, s.settings.checkinFrom], [seven, seven], "continuous switches");
    equal(plan(s, due).due.map(c => c.key), [key], "continuously enabled");
    const off = await write(s, due-1000, toggle(false, null));
    equal(off.settings[from], null, "disabled");
    await write(off, due-1, toggle(true, due-1), due, "CONFLICT");
    for (const final of [due-1, due, due+60009]) {
      await raw(off);
      const trial = final === due ? due : final-9;
      await reject(off, trial, toggle(true, due-60000));
      const on = await write(off, trial, toggle(true, trial), final);
      equal(on.settings[from], final, "reopen at commit");
      if (final < due) equal(plan(on, due).due.map(c => c.key), [key], "enabled before due");
      else excluded(on, final, key);
      await reject(on, final+1, settings({[from]:seven}));
    }
    results.push("DEF-1101 " + kind + " continuous / off / reopen -1 ms, equal, +60 s, cross-minute conflict");
  }

  s = await write(await create(), seven, assign("late"));
  const custom = {type:"createShift", id:"new", name:"新", label:"新", color:"purple",
    times:[{at:"08:00"}, {at:"08:15"}]};
  s = await write(s, late, edit(custom));
  await reject(s, late, (x, trial) => {
    const patch = assign("new")(x, trial);
    patch.schedules[0].minutes[1].eligibleFrom = seven;
    return patch;
  });
  s = await write(s, late, assign("new"), late+20);
  equal(origins(s), [seven, late+20], "direct switch");
  equal(plan(s, late+20).due.map(c => c.key), [checkin], "retained candidate");
  s = await write(s, late+20, edit({type:"clearDate", date:day}));
  s = await write(s, late+21, assign("new"));
  equal(origins(s), [late+21, late+21], "clear and reassign");
  excluded(s, late+21, checkin);
  results.push("DEF-1101 direct switch 07:00 / 08:01:00.020, after clear both .021 NOT_EFFECTIVE");
  s = await write(s, late+21, edit({...custom, type:"replaceShift", times:[{at:"08:00"}, {at:"08:30"}]}), late+30);
  equal([s.schedules[0].updatedAt, s.shifts.at(-1).effectiveAt, ...origins(s)],
    [late+21, late+30, late+21, late+30], "same assignment, new version");
  excluded(s, late+30, checkin);
  results.push("DEF-1101 shift edit retains ineligible minute and assignment time, new minute takes commitAt");

  s = await write(await create(), seven, assign("day"));
  s = await write(s, seven, assign("late"), seven+7);
  equal([s.schedules[0].updatedAt, ...origins(s)], Array(5).fill(seven+7), "same-ms reassignment");
  s = await write(s, seven+7, x => ({schedules:[x.schedules[0], {...x.schedules[0], date:tomorrow}]}), seven+8);
  equal([origins(s)[0], s.schedules[1].minutes[0].eligibleFrom], [seven+7, seven+8], "shared input by date");
  const candidate = plan(s, eight).due[0];
  s = await write(s, eight, () => ({records:[{...candidate, state:"claimed", channel:"system", updatedAt:eight}]}));
  s = await write(s, eight, x => ({records:[{...x.records[0], state:"accepted", calledAt:eight}]}), eight+9);
  const record = s.records[0];
  equal([record.updatedAt, record.calledAt, record.revision], [eight+9, eight, candidate.revision], "same-ms receipt");
  s = await write(s, eight+9, settings({popupSound:false}), eight+10);
  equal(s.records, [record], "unrelated change");
  excluded(s, eight+10, checkin, "PROCESSED");
  await reject(s, eight+10, settings({checkinFrom:eight}));
  await corrupt(s, eight+10, x => x.settings.missingFrom = 0);
  results.push("DEF-1102 +7 / +9 ms, unchanged calledAt and claim revision, occupied ledger preserved");

  s = await write(await create(), seven, edit(custom));
  s = await write(s, seven, assign("new"));
  const nextDay = seven + 86400000;
  await reject(s, nextDay, () => ({schedules:[]}));
  await reject(s, nextDay, x => { x.shifts[1].name = "改写"; return {shifts:x.shifts}; });
  await reject(s, nextDay, x => { x.shifts.forEach(v => v.effectiveAt--); return {shifts:x.shifts}; });
  s = await write(s, nextDay, edit({type:"deleteShift", id:"new"}));
  equal([s.shifts.at(-1).archived, resolveShift(s, day, nextDay).version], [true, 1], "archive history");
  s = await write(s, nextDay, edit({...custom, id:"unused"}));
  s = await write(s, nextDay, edit({type:"deleteShift", id:"unused"}));
  equal(s.shifts.some(v => v.id === "unused"), false, "unreferenced deletion");
  results.push("DEF-1103 past rows and versions protected, archive and unreferenced removal allowed");
  equal(notifications, 0, "notification calls");
  results.push("notification calls 0");
  return results;
}
