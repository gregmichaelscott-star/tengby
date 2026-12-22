import { useState, useEffect, useRef, useCallback, useMemo } from "react";

// ── storage ──────────────────────────────────────────────────────
// New keys for the Jason Build. Old Rugby/Tennis data (tengby:sessions etc.)
// is left untouched in the browser, just no longer shown.
const K = {
  sessions: "tengby:jb:sessions",
  weighins: "tengby:jb:weighins",   // { "YYYY-MM-DD": lb }
  waist:    "tengby:jb:waist",      // { "YYYY-MM-DD": in }
  food:     "tengby:jb:food",       // { "YYYY-MM-DD": { training, checks:{} } }
  start:    "tengby:jb:start",
  deload:   "tengby:jb:last-deload",
  travel:   "tengby:jb:travel",
  unit:     "tengby:jb:unit",       // "lb" | "kg" — display/entry unit
  lastExport: "tengby:jb:last-export", // ts (ms) of the newest session included in the last "Copy for Claude"
};

const load = (k, fb) => { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : fb; } catch { return fb; } };
const save = (k, v)  => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const usePersist = (k, fb) => {
  const [v, setV] = useState(() => load(k, typeof fb === "function" ? fb() : fb));
  useEffect(() => { save(k, v); }, [k, v]);
  return [v, setV];
};

// ── helpers ──────────────────────────────────────────────────────
const localKey = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const todayKey = () => localKey(new Date());
const keyToDate = k => new Date(k + "T00:00:00");
const daysBetween = (a, b) => Math.round((keyToDate(b) - keyToDate(a)) / 86400000);
const addDays = (k, n) => { const d = keyToDate(k); d.setDate(d.getDate() + n); return localKey(d); };
const prettyDate = k => keyToDate(k).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const shortDate = k => keyToDate(k).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const pad2 = n => String(n).padStart(2, "0");
const fmtClock = s => `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
// sessions stay newest-first, so a workout logged late slots in under its own date
const insertByDate = (list, x) => { const i = list.findIndex(y => y.date <= x.date); return i < 0 ? [...list, x] : [...list.slice(0, i), x, ...list.slice(i)]; };
const uid = () => Math.random().toString(36).slice(2, 10);
const num = v => { const n = parseFloat(String(v).replace(",", ".")); return isFinite(n) ? n : null; };
const repRange = reps => { const m = String(reps).match(/(\d+)(?:\s*[–-]\s*(\d+))?/); if (!m) return [null, null]; const lo = +m[1]; return [lo, m[2] ? +m[2] : lo]; };
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const r1 = n => Math.round(n * 10) / 10;
const buzz = () => { try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch {} };

// ── PROGRAM ──────────────────────────────────────────────────────
// inc = lb to add once every set hits the top of the rep range
const SESSIONS = {
  ua: { id: "ua", short: "Upper A", label: "Upper A — Strength", exercises: [
    { name: "Barbell Bench Press", sets: 4, reps: "5–8", rest: 150, inc: 5, ramp: "bar" },
    { name: "Weighted Pull-up / Lat Pulldown", sets: 4, reps: "6–10", rest: 120, inc: 5 },
    { name: "Seated DB Shoulder Press", sets: 3, reps: "8–10", rest: 90, inc: 5 },
    { name: "Chest-Supported Row", sets: 3, reps: "8–12", rest: 90, inc: 5 },
    { name: "DB Lateral Raise", sets: 3, reps: "10–15", rest: 60, inc: 5 },
    { name: "EZ-Bar Curl", sets: 3, reps: "8–12", rest: 60, inc: 5 },
    { name: "Overhead Cable Triceps Ext.", sets: 3, reps: "10–15", rest: 60, inc: 5 },
  ]},
  la: { id: "la", short: "Lower A", label: "Lower A — Squat", exercises: [
    { name: "Back Squat", sets: 4, reps: "5–8", rest: 150, inc: 10, ramp: "bar" },
    { name: "Romanian Deadlift", sets: 3, reps: "6–10", rest: 120, inc: 10 },
    { name: "Walking Lunge", sets: 3, reps: "10/leg", rest: 90, inc: 10 },
    { name: "Lying Leg Curl", sets: 3, reps: "10–15", rest: 60, inc: 10 },
    { name: "Standing Calf Raise", sets: 3, reps: "10–15", rest: 60, inc: 10 },
  ]},
  ub: { id: "ub", short: "Upper B", label: "Upper B — Volume", exercises: [
    { name: "Incline DB Press", sets: 4, reps: "8–12", rest: 120, inc: 5, ramp: "db" },
    { name: "Neutral-Grip Lat Pulldown", sets: 3, reps: "10–12", rest: 90, inc: 5 },
    { name: "Weighted Dip", sets: 3, reps: "8–12", rest: 90, inc: 5 },
    { name: "Seated Cable Row", sets: 3, reps: "10–12", rest: 90, inc: 5 },
    { name: "Cable Lateral Raise", sets: 3, reps: "10–15", rest: 60, inc: 5 },
    { name: "Rear-Delt Fly", sets: 3, reps: "15–20", rest: 60, inc: 5 },
    { name: "Hammer Curl", sets: 3, reps: "10–15", rest: 0, inc: 5, note: "Superset with pushdown" },
    { name: "Triceps Pushdown", sets: 3, reps: "10–15", rest: 60, inc: 5 },
  ]},
  lb: { id: "lb", short: "Lower B", label: "Lower B — Hinge", exercises: [
    { name: "Trap-Bar Deadlift", sets: 4, reps: "4–6", rest: 150, inc: 10, ramp: "bar" },
    { name: "Leg Press", sets: 3, reps: "10–15", rest: 120, inc: 10 },
    { name: "Bulgarian Split Squat", sets: 3, reps: "8–12/leg", rest: 90, inc: 10 },
    { name: "Leg Extension", sets: 3, reps: "12–15", rest: 60, inc: 10 },
    { name: "Seated Calf Raise", sets: 3, reps: "12–20", rest: 60, inc: 10 },
  ]},
  travel: { id: "travel", short: "Hotel Gym", label: "Hotel Gym — Full Body", travel: true, exercises: [
    { name: "Goblet Squat / Bulgarian Split Squat", sets: 3, reps: "10–15", rest: 75, inc: 5, ramp: "db" },
    { name: "DB Bench / Feet-Elevated Push-up", sets: 3, reps: "10–20", rest: 75, inc: 5 },
    { name: "One-Arm DB Row", sets: 3, reps: "10–12/arm", rest: 60, inc: 5 },
    { name: "DB Romanian Deadlift", sets: 3, reps: "10–12", rest: 75, inc: 5 },
    { name: "DB Shoulder Press", sets: 3, reps: "10–12", rest: 60, inc: 5 },
    { name: "Lateral Raise", sets: 3, reps: "15", rest: 0, inc: 5, note: "Superset with curl" },
    { name: "DB Curl", sets: 3, reps: "15", rest: 60, inc: 5 },
  ]},
};
const ROTATION = ["ua", "la", "ub", "lb"];

// ── SWAP OPTIONS ─────────────────────────────────────────────────
// Alternatives for each planned exercise: same muscles, same movement pattern. The swap box only
// offers these (plus anything you've typed in as a swap for that exercise before).
const ALTS = {
  // Upper A
  "Barbell Bench Press": ["DB Bench Press", "Machine Chest Press", "Smith Machine Bench Press"],
  "Weighted Pull-up / Lat Pulldown": ["Assisted Pull-up Machine", "Wide-Grip Lat Pulldown", "Single-Arm Cable Pulldown"],
  "Seated DB Shoulder Press": ["Machine Shoulder Press", "Smith Machine Shoulder Press", "Standing Barbell Overhead Press", "Arnold Press"],
  "Chest-Supported Row": ["Machine Row", "Chest-Supported T-Bar Row", "One-Arm DB Row", "Seated Cable Row"],
  "DB Lateral Raise": ["Cable Lateral Raise", "Machine Lateral Raise", "Lean-Away DB Lateral Raise"],
  "EZ-Bar Curl": ["DB Curl", "Cable Curl", "Barbell Curl", "Machine Preacher Curl"],
  "Overhead Cable Triceps Ext.": ["Overhead DB Triceps Extension", "EZ-Bar Skull Crusher", "Machine Triceps Extension"],
  // Lower A
  "Back Squat": ["Hack Squat", "Smith Machine Squat", "Front Squat", "Leg Press"],
  "Romanian Deadlift": ["DB Romanian Deadlift", "Stiff-Leg Deadlift", "45° Back Extension"],
  "Walking Lunge": ["Reverse Lunge", "Bulgarian Split Squat", "Smith Machine Split Squat", "Step-Up"],
  "Lying Leg Curl": ["Seated Leg Curl", "Standing Single-Leg Curl", "Nordic Curl"],
  "Standing Calf Raise": ["Leg Press Calf Raise", "Smith Machine Calf Raise", "Seated Calf Raise"],
  // Upper B
  "Incline DB Press": ["Incline Barbell Press", "Incline Smith Machine Press", "Incline Machine Press"],
  "Neutral-Grip Lat Pulldown": ["Wide-Grip Lat Pulldown", "Assisted Pull-up Machine", "Single-Arm Cable Pulldown"],
  "Weighted Dip": ["Dip Assist Machine", "Seated Dip Machine", "Decline Bench Press", "Close-Grip Bench Press"],
  "Seated Cable Row": ["Machine Row", "Single-Arm Cable Row", "One-Arm DB Row", "Chest-Supported T-Bar Row"],
  "Cable Lateral Raise": ["DB Lateral Raise", "Machine Lateral Raise", "Lean-Away DB Lateral Raise"],
  "Rear-Delt Fly": ["Reverse Pec Deck", "Cable Rear-Delt Fly", "Face Pull", "Bent-Over DB Rear-Delt Raise"],
  "Hammer Curl": ["Rope Cable Hammer Curl", "Cross-Body Hammer Curl", "Reverse-Grip EZ Curl"],
  "Triceps Pushdown": ["Rope Pushdown", "Single-Arm Cable Pushdown", "Machine Triceps Extension"],
  // Lower B
  "Trap-Bar Deadlift": ["Conventional Deadlift", "Sumo Deadlift"],
  "Leg Press": ["Hack Squat", "Pendulum Squat", "Smith Machine Squat", "Belt Squat"],
  "Bulgarian Split Squat": ["Reverse Lunge", "Walking Lunge", "Smith Machine Split Squat", "Step-Up"],
  "Leg Extension": ["Single-Leg Extension", "Sissy Squat", "Reverse Nordic"],
  "Seated Calf Raise": ["Standing Calf Raise", "Leg Press Calf Raise", "Smith Machine Calf Raise"],
  // Hotel gym
  "Goblet Squat / Bulgarian Split Squat": ["Reverse Lunge", "Step-Up", "Leg Press"],
  "DB Bench / Feet-Elevated Push-up": ["Machine Chest Press", "Cable Chest Press", "Push-up"],
  "One-Arm DB Row": ["Seated Cable Row", "Machine Row", "Inverted Row"],
  "DB Romanian Deadlift": ["Single-Leg DB RDL", "45° Back Extension"],
  "DB Shoulder Press": ["Machine Shoulder Press", "Arnold Press", "Pike Push-up"],
  "Lateral Raise": ["Cable Lateral Raise", "Machine Lateral Raise", "Band Lateral Raise"],
  "DB Curl": ["Cable Curl", "EZ-Bar Curl", "Band Curl"],
};

// ── CORE ROTATION ────────────────────────────────────────────────
// Every session ends with one core exercise. Each slot trains a different job and swaps to the
// next variation every 4 weeks, counted from Mon 14 Dec 2026, then cycles round again.
const AB_EPOCH = "2026-12-14";
const AB_BLOCK_DAYS = 28;
const AB = {
  ua: { focus: "Obliques / anti-rotation", list: [
    { name: "Pallof Press", sets: 3, reps: "10–12/side", rest: 45, inc: 5, note: "Brace hard, press out and hold 2 s — don't let the cable turn you" },
    { name: "Cable Woodchop (high to low)", sets: 3, reps: "10–12/side", rest: 45, inc: 5, note: "Turn through the hips and ribs, arms stay long" },
    { name: "Landmine Rotation", sets: 3, reps: "8–10/side", rest: 60, inc: 5, note: "Slow and controlled, pivot the back foot" },
  ]},
  la: { focus: "Hanging / lower abs", list: [
    { name: "Hanging Knee Raise", sets: 3, reps: "10–15", rest: 60, inc: 0, note: "Curl the pelvis up at the top, no swinging" },
    { name: "Hanging Leg Raise", sets: 3, reps: "8–12", rest: 60, inc: 0, note: "Legs as straight as you can, lower in 3 s. Bend the knees to finish a set" },
    { name: "Weighted Hanging Knee Raise", sets: 3, reps: "8–12", rest: 60, inc: 5, note: "Light DB between the feet or ankle weights" },
  ]},
  ub: { focus: "Anti-extension", list: [
    { name: "Weighted Plank", sets: 3, reps: "30–45 s", rest: 45, inc: 10, note: "Log seconds as reps. Plate on the upper back, squeeze glutes" },
    { name: "Dead Bug (weighted)", sets: 3, reps: "8–10/side", rest: 45, inc: 5, note: "Light plate or DB held overhead, low back stays pinned" },
    { name: "Stir the Pot", sets: 3, reps: "8–10/way", rest: 45, inc: 0, note: "Forearms on a Swiss ball, small slow circles" },
  ]},
  lb: { focus: "Loaded crunch", list: [
    { name: "Cable Crunch", sets: 3, reps: "10–15", rest: 60, inc: 5, note: "Hips stay still, crunch ribs to pelvis" },
    { name: "Ab Wheel Rollout", sets: 3, reps: "8–12", rest: 60, inc: 0, note: "From the knees. Roll out further each week" },
    { name: "Weighted Decline Sit-up", sets: 3, reps: "10–15", rest: 60, inc: 5, note: "Plate on the chest, lower in 3 s" },
  ]},
  travel: { focus: "Hotel gym core", list: [
    { name: "Plank", sets: 3, reps: "40–60 s", rest: 45, inc: 0, note: "Log seconds as reps" },
    { name: "Dead Bug", sets: 3, reps: "10/side", rest: 45, inc: 0, note: "Hold a light DB overhead to make it harder" },
    { name: "Side Plank", sets: 3, reps: "30–45 s/side", rest: 45, inc: 0, note: "Log seconds as reps" },
  ]},
};
// Earlier names for the same exercise, so the progress hint carries over.
const ALIASES = { "Cable Crunch": ["Cable Crunch / Ab Wheel"] };
const abSlotOf = name => Object.values(AB).find(x => x.list.some(e => e.name === name)) || null;
const abByName = name => { for (const x of Object.values(AB)) { const v = x.list.find(e => e.name === name); if (v) return v; } return null; };
const abBlock = (k = todayKey()) => Math.max(0, Math.floor(daysBetween(AB_EPOCH, k) / AB_BLOCK_DAYS));
const abSwitchDate = () => addDays(AB_EPOCH, (abBlock() + 1) * AB_BLOCK_DAYS);
// Puts the current block's core exercise at the end of each session (run on every render).
function applyAbBlock(k = todayKey()) {
  const b = abBlock(k);
  for (const id of Object.keys(AB)) {
    const exs = SESSIONS[id].exercises;
    const entry = { ...AB[id].list[b % AB[id].list.length], ab: true };
    const i = exs.findIndex(e => e.ab);
    if (i < 0) exs.push(entry); else exs[i] = entry;
  }
}
applyAbBlock();

// Weekly split, indexed by JS getDay() (0 = Sun). `session` is a SESSIONS id on lifting days.
const WEEK = [
  { d: "Sun", label: "Rest",           note: "Full rest. Get your steps in and prep food for the week." },
  { d: "Mon", label: "Upper A",        session: "ua" },
  { d: "Tue", label: "Lower A",        session: "la" },
  { d: "Wed", label: "Rest or zone 2", note: "Optional zone 2: 25–35 min incline walk, bike or rower at a conversational pace. Otherwise rest." },
  { d: "Thu", label: "Upper B",        session: "ub" },
  { d: "Fri", label: "Lower B",        session: "lb" },
  { d: "Sat", label: "Cardio or sport", note: "Zone 2 or something active you enjoy. Optional: one hard interval session (6–10 × 20 s sled or bike sprints) — use the Timer tab." },
];
const planFor = k => WEEK[keyToDate(k).getDay()];
const isLower = id => id === "la" || id === "lb";

// ── WARM-UPS ─────────────────────────────────────────────────────
// General warm-up by session type (~8 min), then ramp-up sets on the first big lift.
const WARMUPS = {
  upper: [
    "5 min easy rower or bike — just break a sweat",
    "Band pull-aparts × 15",
    "Band or broomstick shoulder pass-throughs × 10",
    "Scap push-ups × 10",
    "Light face pulls or band rows × 15",
    "Arm circles × 10 each way",
  ],
  lower: [
    "5 min bike or incline walk",
    "Leg swings × 10 each way, each leg",
    "Bodyweight squats × 15 — pause 2 s at the bottom",
    "Glute bridges × 15",
    "Reverse lunges × 6 / leg",
    "Ankle rocks against a wall × 10 / side",
  ],
  travel: [
    "5 min treadmill, bike or brisk stairs",
    "World's greatest stretch × 5 / side",
    "Bodyweight squats × 15",
    "Push-ups × 10",
    "Arm circles × 10 each way + band pull-aparts if you have one",
  ],
};
const warmupFor = id => id === "travel" ? WARMUPS.travel : isLower(id) ? WARMUPS.lower : WARMUPS.upper;

// Ramp-up sets toward the working weight. kind: "bar" (barbell / trap bar) or "db" (per dumbbell).
function rampSets(weight, unit, kind) {
  const w = num(weight);
  const step = unit === "kg" ? 2.5 : 5;
  const bar = unit === "kg" ? 20 : 45;
  const rnd = x => Math.round(x / step) * step;
  if (kind === "db") {
    if (!w) return "1–2 light sets (about half, then three-quarters of your work weight) × 8–10, 5";
    const sets = [[0.5, 10], [0.75, 5]].map(([p, r]) => [rnd(w * p), r]).filter(([x]) => x > 0 && x < w);
    return sets.map(([x, r]) => `${x}×${r}`).join(" · ") || "1 light set × 10";
  }
  if (!w || w <= bar) return `Empty bar × 10, then a few lighter sets up to your work weight`;
  const out = [[bar, 10]];
  for (const [p, r] of [[0.5, 5], [0.7, 3], [0.85, 1]]) {
    const x = rnd(w * p);
    if (x > out[out.length - 1][0] && x < w) out.push([x, r]);
  }
  return out.map(([x, r]) => `${x}×${r}`).join(" · ");
}

function WarmupList({ id, compact }) {
  return (
    <ul style={{...s.tipList, marginTop: compact ? 6 : 0}}>
      {warmupFor(id).map((x, i) => <li key={i} style={{...s.tipItem, fontSize: compact ? 13 : 14, marginBottom: 4}}>{x}</li>)}
    </ul>
  );
}

// ── weight units ─────────────────────────────────────────────────
// Lifts keep the unit they were logged in; body weight is stored in lb.
// UNIT is the display/entry unit picked in the header (set by the app on each render).
const KG_LB = 2.20462;
let UNIT = load(K.unit, "lb");
const toUnit = (w, from = "lb") => from === UNIT ? w : from === "kg" ? w * KG_LB : w / KG_LB;
const fromLb = lb => UNIT === "kg" ? lb / KG_LB : lb;
const toLbFromUnit = v => UNIT === "kg" ? v * KG_LB : v;
const plateStep = () => UNIT === "kg" ? 2.5 : 5;
const showW = (w, from) => { const n = num(w); return n === null ? w : `${r1(toUnit(n, from || "lb"))}`; };

// ── progress maths ───────────────────────────────────────────────
const toLb = (w, unit) => unit === "kg" ? w * KG_LB : w;
// Epley estimate; only trusted up to ~12 reps
const e1rm = (w, reps) => reps <= 1 ? w : w * (1 + Math.min(reps, 12) / 30);

// last logged instance of an exercise (sessions are newest-first)
function lastFor(sessions, name) {
  for (const s of sessions) {
    if (s.deload) continue;
    const ex = s.exercises.find(e => e.name === name || (ALIASES[name] || []).includes(e.name));
    if (ex && ex.sets.some(st => num(st.weight) !== null || num(st.reps) !== null)) return { date: s.date, ex };
  }
  return null;
}

function suggestion(sessions, ex) {
  const last = lastFor(sessions, ex.name);
  const [, top] = repRange(ex.reps);
  if (!last) return { text: /assist/i.test(ex.name)
    ? "First time: log the assist weight — pick enough help that you could do 2 more reps. Less assist = progress."
    : "First time: pick a weight you could do for 2 more reps.", weight: "" };
  const sets = last.ex.sets.filter(st => num(st.reps) !== null);
  const unit = UNIT;
  const lastUnit = last.ex.sets[0]?.unit || "lb";
  const inU = st => { const w = num(st.weight); return w === null ? null : toUnit(w, st.unit || lastUnit); };
  const weights = sets.map(inU).filter(w => w !== null);
  // converted weights snap to the nearest small plate pair
  const snap = x => lastUnit === unit ? r1(x) : r1(Math.round(x / (unit === "kg" ? 1.25 : 2.5)) * (unit === "kg" ? 1.25 : 2.5));
  // Assist machines (dip / pull-up assist) count down: less assist weight = harder.
  const assisted = /assist/i.test(ex.name);
  const topW = weights.length ? snap(assisted ? Math.min(...weights) : Math.max(...weights)) : null;
  const best = assisted
    ? sets.reduce((b, st) => (inU(st) ?? Infinity) <= (b ? inU(b) ?? Infinity : Infinity) ? st : b, null)
    : sets.reduce((b, st) => (inU(st) ?? 0) >= (b ? inU(b) ?? -1 : -1) ? st : b, null);
  const lastTxt = best ? `${num(best.weight) !== null ? snap(inU(best)) + " " + unit + (assisted ? " assist" : "") : "BW"} × ${best.reps}` : "—";
  const allTop = top && sets.length >= ex.sets && sets.every(st => num(st.reps) >= top);
  if (allTop && ex.inc && topW !== null) {
    const inc = unit === "kg" ? (ex.inc >= 10 ? 5 : 2.5) : ex.inc;
    if (assisted) {
      const next = Math.max(0, r1(topW - inc));
      return { text: next === 0
        ? `Last ${shortDate(last.date)}: ${lastTxt}. Hit the top of the range — try it with no assist.`
        : `Last ${shortDate(last.date)}: ${lastTxt}. Hit the top of the range — drop the assist to ${next} ${unit}.`, weight: String(next), up: true, unit };
    }
    return { text: `Last ${shortDate(last.date)}: ${lastTxt}. Hit the top of the range — go ${r1(topW + inc)} ${unit}.`, weight: String(r1(topW + inc)), up: true, unit };
  }
  if (allTop) return { text: `Last ${shortDate(last.date)}: ${lastTxt}. Top of range — make it harder.`, weight: topW !== null ? String(topW) : "", up: true, unit };
  return { text: `Last ${shortDate(last.date)}: ${lastTxt}. Same weight, beat the reps.`, weight: topW !== null ? String(topW) : "", unit };
}

// ── main app ─────────────────────────────────────────────────────
export default function Tengby() {
  const [tab, setTab]             = useState("today");
  const [sessions, setSessions]   = usePersist(K.sessions, []);
  const [weighins, setWeighins]   = usePersist(K.weighins, {});
  const [waist, setWaist]         = usePersist(K.waist, {});
  const [unit, setUnit]           = usePersist(K.unit, "lb");
  UNIT = unit;
  // Day shown on the Today tab: null = today, or a past date key when catching up on a missed log.
  const [pastDay, setPastDay]     = useState(null);
  const day = tab === "today" && pastDay && pastDay < todayKey() ? pastDay : todayKey();
  applyAbBlock(day);
  const [food, setFood]           = usePersist(K.food, {});
  const [start, setStart]         = usePersist(K.start, todayKey);
  const [lastDeload, setLastDeload] = usePersist(K.deload, null);
  const [travel, setTravel]       = usePersist(K.travel, false);
  const [lastExport, setLastExport] = usePersist(K.lastExport, 0);
  const [logModal, setLogModal]   = useState(null); // { sessionId, deload }
  const [pendingPreset, setPendingPreset] = useState(null);

  const plan = planFor(day);
  const nextId = travel ? "travel" : plan.session || null; // null = no lifting scheduled today
  const deloadFrom = lastDeload || start;
  const daysSinceDeload = daysBetween(deloadFrom, todayKey());

  // A session saved from "Keep editing" keeps its id and date and replaces the original in place.
  const saveSession = data => {
    const isEdit = sessions.some(x => x.id === data.id);
    setSessions(prev => isEdit ? prev.map(x => x.id === data.id ? data : x) : insertByDate(prev, data));
    if (data.deload && !isEdit) setLastDeload(cur => cur && cur > data.date ? cur : data.date);
    setLogModal(null); setPastDay(null); setTab("log");
  };
  const deleteSession = id => setSessions(prev => prev.filter(s => s.id !== id));

  // Backup = a JSON file with everything. Restore only ADDS: it never removes or overwrites what's already here.
  const backupData = { sessions, weighins, waist, food, start, lastDeload };
  const restoreBackup = d => {
    const curIds = new Set(sessions.map(x => x.id));
    const newSessions = (Array.isArray(d.sessions) ? d.sessions : []).filter(x => x && x.id && x.date && Array.isArray(x.exercises) && !curIds.has(x.id));
    const newKeys = (cur, bak) => Object.keys(bak && typeof bak === "object" ? bak : {}).filter(k => !(k in cur));
    const nW = newKeys(weighins, d.weighins), nWa = newKeys(waist, d.waist), nF = newKeys(food, d.food);
    if (newSessions.length) setSessions(prev => [...prev, ...newSessions].sort((a, b) => a.date !== b.date ? (a.date < b.date ? 1 : -1) : (b.ts || 0) - (a.ts || 0)));
    if (nW.length) setWeighins(prev => ({ ...d.weighins, ...prev }));
    if (nWa.length) setWaist(prev => ({ ...d.waist, ...prev }));
    if (nF.length) setFood(prev => ({ ...d.food, ...prev }));
    if (typeof d.start === "string" && d.start < start) setStart(d.start);
    if (typeof d.lastDeload === "string" && (!lastDeload || d.lastDeload > lastDeload)) setLastDeload(d.lastDeload);
    return { sessions: newSessions.length, weighins: nW.length, waist: nWa.length, food: nF.length };
  };
  const openLog = (sessionId, deload = false) => setLogModal({ sessionId, deload, date: day });
  const editSession = saved => SESSIONS[saved.dayId] && setLogModal({ sessionId: saved.dayId, deload: !!saved.deload, existing: saved });

  const tabs = [["today","Today"],["plan","Plan"],["log","Log"],["progress","Progress"],["food","Food"],["timer","Timer"]];

  return (
    <div style={s.app}>
      <style>{css}</style>
      <header style={s.header}>
        <div style={s.headerInner}>
          <h1 style={s.wordmark}>TENGBY</h1>
          <div style={{display:"flex",alignItems:"center",gap:10}}>
            <span style={s.dateChip}>{prettyDate(todayKey())}</span>
            <div style={s.unitToggle} role="group" aria-label="Weight units">
              {["lb","kg"].map(u => <button key={u} onClick={() => setUnit(u)} style={{...s.unitToggleBtn, ...(unit===u ? s.unitToggleOn : {})}}>{u}</button>)}
            </div>
          </div>
        </div>
        <div style={s.sportSwitch}>
          {[[false,"Home gym"],[true,"Travel mode"]].map(([v,label]) => (
            <button key={label} onClick={() => setTravel(v)} style={{...s.sportBtn, ...(travel===v ? s.sportBtnActive : {})}}>{label}</button>
          ))}
        </div>
        <nav style={s.tabs}>
          {tabs.map(([id,label]) => (
            <button key={id} onClick={() => { setPastDay(null); setTab(id); }} style={{...s.tabBtn, ...(tab===id ? s.tabBtnActive : {})}}>{label}</button>
          ))}
        </nav>
      </header>

      <main style={s.main} key={unit}>
        {tab === "today"    && <TodayTab day={day} setDay={setPastDay} nextId={nextId} plan={plan} sessions={sessions} travel={travel} daysSinceDeload={daysSinceDeload} start={start} weighins={weighins} food={food} openLog={openLog} editSession={editSession} goTab={setTab} />}
        {tab === "plan"     && <PlanTab openLog={openLog} />}
        {tab === "log"      && <LogTab sessions={sessions} deleteSession={deleteSession} editSession={editSession} backup={<>
          <ExportCard sessions={sessions} weighins={weighins} waist={waist} lastExport={lastExport} setLastExport={setLastExport} />
          <BackupCard data={backupData} onRestore={restoreBackup} />
        </>} />}
        {tab === "progress" && <ProgressTab weighins={weighins} setWeighins={setWeighins} waist={waist} setWaist={setWaist} sessions={sessions} start={start} />}
        {tab === "food"     && <FoodTab food={food} setFood={setFood} sessions={sessions} />}
        {tab === "timer"    && <TimerTab pendingPreset={pendingPreset} onConsumePreset={() => setPendingPreset(null)} />}
      </main>

      {logModal && (
        <LogModal key={logModal.existing?.id || logModal.sessionId} session={SESSIONS[logModal.sessionId]} deload={logModal.deload} existing={logModal.existing} date={logModal.existing?.date || logModal.date}
          history={logModal.existing ? sessions.filter(x => x.id !== logModal.existing.id) : sessions.filter(x => x.date <= logModal.date)}
          onSave={saveSession} onClose={() => setLogModal(null)} />
      )}
    </div>
  );
}

const dayArrow = { width: 44, height: 44, background: "none", border: "1px solid #8886", borderRadius: 10, color: "inherit", fontSize: 24, lineHeight: 1 };

// ── TODAY TAB ────────────────────────────────────────────────────
function TodayTab({ day, setDay, nextId, plan, sessions: allSessions, travel, daysSinceDeload, start, weighins, food, openLog, editSession, goTab }) {
  const [showWarm, setShowWarm] = useState(false);
  const sess = nextId ? SESSIONS[nextId] : null;
  const today = todayKey();
  const isToday = day === today;
  const sessions = allSessions.filter(x => x.date <= day); // weight hints only look at what came before
  const goDay = n => { const k = addDays(day, n); setDay(k >= today ? null : k); };
  const dayName = isToday ? "Today" : day === addDays(today, -1) ? "Yesterday" : shortDate(day);
  const doneToday = sessions.filter(x => x.date === day);
  const weekAgo = addDays(today, -6);
  const thisWeek = sessions.filter(x => x.date >= weekAgo && !x.deload).length;
  const weekNo = Math.floor(daysBetween(start, today) / 7) + 1;
  const deloadDue = !travel && daysSinceDeload >= 42;
  const foodToday = food[today];
  const foodDone = foodToday ? Object.values(foodToday.checks || {}).filter(Boolean).length : 0;
  const finished = doneToday.length > 0;
  const tmr = WEEK[(new Date().getDay() + 1) % 7];
  const tmrSess = travel ? SESSIONS.travel : tmr.session ? SESSIONS[tmr.session] : null;
  const tmrLabel = tmrSess ? tmrSess.label : tmr.label === "Rest" ? "Rest and relaxation" : tmr.label;
  const doneSets = doneToday.reduce((t, x) => t + x.exercises.reduce((a, ex) => a + ex.sets.filter(st => st.done).length, 0), 0);

  return (
    <div>
      <div style={{display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 14}}>
        <button style={dayArrow} onClick={() => goDay(-1)} aria-label="Previous day">‹</button>
        <button style={{background: "none", border: "none", padding: 6, minHeight: 44, color: isToday ? colors.paper : colors.amber, font: "inherit", fontWeight: 600, textAlign: "center"}} onClick={() => setDay(null)} disabled={isToday}>
          {isToday ? `Today · ${prettyDate(day)}` : prettyDate(day)}
          {!isToday && <span style={{...s.hint, display: "block", color: colors.paperDim, fontWeight: 400}}>Tap to go back to today</span>}
        </button>
        <button style={{...dayArrow, opacity: isToday ? 0.25 : 1}} onClick={() => goDay(1)} disabled={isToday} aria-label="Next day">›</button>
      </div>

      {isToday && <div style={s.statRow}>
        <Stat label="Week" value={weekNo} />
        <Stat label="Sessions / 7d" value={`${thisWeek}/${travel ? 3 : 4}`} />
        <Stat label={`Weighed today (${UNIT})`} value={weighins[today] ? `${r1(fromLb(weighins[today]))}` : "—"} onClick={() => goTab("progress")} />
        <Stat label="Food checks" value={foodDone} onClick={() => goTab("food")} />
      </div>}

      {isToday && deloadDue && (
        <section style={{...s.card, borderColor: colors.coral}}>
          <h2 style={{...s.cardTitle, color: colors.coral, marginBottom: 6}}>Deload due</h2>
          <p style={s.bodyText}>It's been {Math.floor(daysSinceDeload / 7)} weeks. Run this week light: same exercises, half the sets, about 70% of your weights. Tap "Log as deload" on each session — the clock resets after the first.</p>
        </section>
      )}

      {finished && <>
        <section style={{...s.card, ...s.doneCard}}>
          <h2 style={s.doneTitle}>Done &amp; Dusted</h2>
          {doneToday.map(x => <div key={x.id} style={s.doneSess}>✓ {x.dayLabel}</div>)}
          <div style={{...s.pickRow, justifyContent: "center", marginTop: 12}}>
            {doneToday.filter(x => SESSIONS[x.dayId]).map(x => (
              <button key={x.id} style={s.chipBtn} onClick={() => editSession(x)}>✎ Keep editing{doneToday.length > 1 ? ` · ${x.dayLabel}` : ""}</button>
            ))}
          </div>
          {doneSets > 0 && <div style={{...s.hint, color: colors.paperDim, marginTop: 6}}>{doneSets} set{doneSets === 1 ? "" : "s"} ticked off. Eat, sleep, recover.</div>}
        </section>
        {isToday && <section style={s.card}>
          <div style={s.miniLabel}>Up next · {tmr.d}{travel ? " · travel" : ""}</div>
          <h2 style={{...s.cardTitle, fontSize: 28, margin: "2px 0 10px", color: tmrSess ? colors.amber : colors.sage}}>{tmrLabel}</h2>
          {tmrSess
            ? <ExerciseList exercises={tmrSess.exercises} sessions={sessions} />
            : <p style={{...s.bodyText, margin: 0}}>{tmr.note}</p>}
          <div style={s.pickRow}>
            <span style={s.miniLabel}>Train anyway:</span>
            {ROTATION.map(id => (
              <button key={id} style={s.chipBtn} onClick={() => openLog(id)}>{SESSIONS[id].short}</button>
            ))}
          </div>
        </section>}
      </>}

      {!finished && !sess && (
        <section style={s.card}>
          <div style={s.miniLabel}>{dayName} · {plan.d}</div>
          <h2 style={{...s.cardTitle, fontSize: 28, margin: "2px 0 10px", color: colors.sage}}>{plan.label}</h2>
          <p style={{...s.bodyText, margin: 0}}>{plan.note}</p>
          <div style={s.pickRow}>
            <span style={s.miniLabel}>Train anyway:</span>
            {ROTATION.map(id => (
              <button key={id} style={s.chipBtn} onClick={() => openLog(id)}>{SESSIONS[id].short}</button>
            ))}
          </div>
        </section>
      )}

      {!finished && sess && <section style={s.card}>
        <div style={s.miniLabel}>{travel ? "Travel session" : `${dayName} · ${plan.d}`}</div>
        <h2 style={{...s.cardTitle, fontSize: 28, margin: "2px 0 12px", color: colors.amber}}>{sess.label}</h2>
        <button style={s.warmToggle} onClick={() => setShowWarm(v => !v)}>
          <span>Warm-up · ~8 min</span><span style={{color: colors.paperDim}}>{showWarm ? "▲" : "▼"}</span>
        </button>
        {showWarm && <div style={{padding: "2px 0 10px"}}><WarmupList id={nextId} compact /><div style={{...s.hint, marginTop: 6}}>Then ramp-up sets on the first big lift — the app works them out when you start.</div></div>}
        <ExerciseList exercises={sess.exercises} sessions={sessions} />
        <div style={s.dayActions}>
          <button style={s.dayActionBtn} onClick={() => openLog(nextId)}>{isToday ? "Start session" : "Log this workout"}</button>
          {deloadDue && <button style={s.dayActionBtnAlt} onClick={() => openLog(nextId, true)}>Log as deload</button>}
        </div>
        {!travel && (
          <div style={s.pickRow}>
            <span style={s.miniLabel}>Or pick:</span>
            {ROTATION.filter(id => id !== nextId).map(id => (
              <button key={id} style={s.chipBtn} onClick={() => openLog(id)}>{SESSIONS[id].short}</button>
            ))}
          </div>
        )}
      </section>}

      {isToday && <section style={s.card}>
        <h2 style={s.cardTitle}>Every day</h2>
        <ul style={s.tipList}>
          <li style={s.tipItem}>8,000–10,000 steps</li>
          <li style={s.tipItem}>Weigh in first thing, log it in Progress</li>
          <li style={s.tipItem}>Protein at every meal — tick it off in Food</li>
          {travel && <li style={s.tipItem}>Travel: eat at maintenance, 1 cupped hand of carbs per meal, hold protein</li>}
        </ul>
      </section>}
    </div>
  );
}

function ExerciseList({ exercises, sessions }) {
  return (
    <ul style={s.exList}>
      {exercises.map((ex, i) => {
        const sug = suggestion(sessions, ex);
        return (
          <li key={i} style={{...s.exItem, flexDirection: "column", gap: 3, padding: "9px 0"}}>
            <div style={{display: "flex", justifyContent: "space-between", gap: 10}}>
              <span>{ex.name}</span>
              <span style={s.exSetsReps}>{ex.sets} × {ex.reps}</span>
            </div>
            <span style={{...s.hint, color: sug.up ? colors.amber : colors.sage}}>{sug.up ? "▲ " : ""}{sug.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Stat({ label, value, onClick }) {
  return (
    <button style={s.stat} onClick={onClick} disabled={!onClick}>
      <span style={s.statValue}>{value}</span>
      <span style={s.statLabel}>{label}</span>
    </button>
  );
}

// ── LOG MODAL ────────────────────────────────────────────────────
const swapChip = { marginTop: 0, width: "auto", padding: "6px 10px", borderStyle: "solid", textAlign: "left" };
const swapLink = { marginTop: 2, width: "auto", border: "none", padding: "4px 0", textAlign: "left" }; // colour set at use (colors is defined below)

// Rebuild the editable state from a saved session. Saved exercises are in plan order (swaps keep
// their slot), so plan fields (sets, reps, rest, ramp…) come from the same index.
function exDataFromSaved(session, saved, history) {
  return saved.exercises.map((sx, i) => {
    const cur = session.exercises[i];
    // a core exercise from an earlier 4-week block keeps its own sets and reps
    const plan = (cur && cur.ab && sx.name !== cur.name && !sx.swappedFrom && abByName(sx.name) ? { ...abByName(sx.name), ab: true } : cur) || (() => {
      const m = /^(\d+)\s*×\s*(.+)$/.exec(sx.planned || "");
      return { name: sx.swappedFrom || sx.name, sets: m ? Number(m[1]) : sx.sets.length, reps: m ? m[2] : "" };
    })();
    const sug = suggestion(history, { ...plan, name: sx.name });
    return { ...plan, name: sx.name, swappedFrom: sx.swappedFrom, hint: sug.text, loggedSets: sx.sets.map(st => ({ ...st })) };
  });
}

function LogModal({ session, deload, existing, date, history, onSave, onClose }) {
  const [exData, setExData] = useState(() => existing ? exDataFromSaved(session, existing, history) : session.exercises.map(ex => {
    const sug = suggestion(history, ex);
    const n = deload ? Math.max(1, Math.ceil(ex.sets / 2)) : ex.sets;
    const w = deload && num(sug.weight) ? String(Math.round(num(sug.weight) * 0.7 / plateStep()) * plateStep()) : sug.weight;
    return { ...ex, hint: sug.text, loggedSets: Array.from({ length: n }, () => ({ reps: "", weight: w, unit: UNIT, done: false })) };
  }));
  const [notes, setNotes] = useState(existing?.notes || "");
  const [rpe, setRpe] = useState(existing?.rpe || "");
  const [swap, setSwap] = useState(null); // { ei, text } while the swap box is open
  // Swap options for one exercise: its listed alternatives (core: the other variations in the
  // same slot), then anything you've used as a swap for it before. Never the whole exercise list.
  const swapOptions = useCallback(ex => {
    const original = ex.swappedFrom || ex.name;
    const slot = ex.ab ? abSlotOf(original) : null;
    const listed = slot ? slot.list.map(v => v.name) : (ALTS[original] || []);
    const used = [];
    for (const sess of history) for (const sx of sess.exercises) if (sx.swappedFrom === original) used.push(sx.name);
    const out = [];
    for (const n of [...listed, ...used]) if (n !== original && n !== ex.name && !out.includes(n)) out.push(n);
    return out;
  }, [history]);

  // Swap an exercise for an alternative (machine taken, etc.). The session saves the actual
  // exercise under its own name — so its progress line stays separate — plus `swappedFrom`.
  const applySwap = (ei, rawName) => {
    const name = rawName.trim();
    setSwap(null);
    if (!name) return;
    setExData(prev => prev.map((ex, i) => {
      if (i !== ei) return ex;
      const original = ex.swappedFrom || ex.name;
      if (name === ex.name) return ex;
      const back = name === original; // swapping back to the planned exercise
      const sug = suggestion(history, { ...ex, name });
      const w = deload && num(sug.weight) ? String(Math.round(num(sug.weight) * 0.7 / plateStep()) * plateStep()) : sug.weight;
      return {
        ...ex, name, swappedFrom: back ? undefined : original, hint: sug.text,
        // only re-fill weights on sets not yet ticked; ticked sets keep what was entered
        loggedSets: ex.loggedSets.map(st => st.done ? st : { ...st, weight: w }),
      };
    }));
  };
  const late = !existing && date < todayKey(); // logging a past day: no warm-up or rest timers
  const [warmOpen, setWarmOpen] = useState(!deload && !existing && !late);
  const [warmDone, setWarmDone] = useState(!!existing || late);
  const [rest, setRest] = useState(null); // { end, total, name }
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!rest) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [rest]);
  const restLeft = rest ? Math.max(0, Math.ceil((rest.end - now) / 1000)) : 0;
  const buzzed = useRef(false);
  useEffect(() => { if (rest && restLeft === 0 && !buzzed.current) { buzzed.current = true; buzz(); } }, [rest, restLeft]);

  const updateSet = (ei, si, field, val) => setExData(prev => prev.map((ex, i) => i !== ei ? ex : {
    ...ex, loggedSets: ex.loggedSets.map((st, j) => j !== si ? st : { ...st, [field]: val })
  }));

  const toggleSetDone = (ei, si) => {
    const ex = exData[ei], st = ex.loggedSets[si];
    if (!st.done) {
      if (ex.rest && !late) { buzzed.current = false; setRest({ end: Date.now() + ex.rest * 1000, total: ex.rest, name: ex.name }); setNow(Date.now()); }
    }
    setExData(prev => prev.map((e, i) => i !== ei ? e : { ...e, loggedSets: e.loggedSets.map((x, j) => j !== si ? x : { ...x, done: !x.done, reps: x.reps || (!x.done ? String(repRange(e.reps)[1] || "") : x.reps) }) }));
  };

  const addSet = ei => setExData(prev => prev.map((ex, i) => i !== ei ? ex : {
    ...ex, loggedSets: [...ex.loggedSets, { reps: "", weight: ex.loggedSets[ex.loggedSets.length - 1]?.weight || "", unit: UNIT, done: false }]
  }));
  const removeSet = (ei, si) => setExData(prev => prev.map((ex, i) => i !== ei ? ex : ({ ...ex, loggedSets: ex.loggedSets.filter((_, j) => j !== si) })));

  const handleSave = () => onSave({
    // ts is bumped on edit so the updated session goes out again with the next "Copy for Claude"
    id: existing ? existing.id : uid(), date, ts: Date.now(), dayId: session.id,
    dayLabel: session.label + (deload ? " (deload)" : ""), deload,
    exercises: exData.map(ex => ({ name: ex.name, ...(ex.swappedFrom ? { swappedFrom: ex.swappedFrom } : {}), planned: `${ex.sets} × ${ex.reps}`, sets: ex.loggedSets })),
    notes, rpe,
  });

  return (
    <div style={s.overlay} onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={s.modal}>
        <div style={s.modalHeader}>
          <div>
            <div style={s.modalTitle}>{session.label}</div>
            <div style={s.modalSub}>{existing ? `Editing ${existing.date === todayKey() ? "today's" : prettyDate(existing.date) + "'s"} session — pick up where you left off` : late ? `Logging ${prettyDate(date)}${deload ? " — deload" : ""}` : deload ? "Deload — half sets, ~70% weight" : "Tick a set to start its rest timer"}</div>
          </div>
          <button onClick={onClose} style={s.closeBtn} aria-label="Close">✕</button>
        </div>

        {rest && (
          <div style={{...s.restBar, background: restLeft === 0 ? colors.sage : colors.amber}}>
            <span>{restLeft === 0 ? "Rest done — go" : `Rest · ${rest.name}`}</span>
            <span style={s.restClock}>{fmtClock(restLeft)}</span>
            <button style={s.restSkip} onClick={() => setRest(null)}>{restLeft === 0 ? "OK" : "Skip"}</button>
          </div>
        )}

        <div style={s.modalBody}>
          <div style={{...s.exBlock, paddingTop: 12}}>
            <button style={s.warmToggle} onClick={() => setWarmOpen(v => !v)}>
              <span style={{color: warmDone ? colors.sage : colors.amber}}>{warmDone ? "✓ Warm-up done" : "Warm-up · ~8 min"}</span>
              <span style={{color: colors.paperDim}}>{warmOpen ? "▲" : "▼"}</span>
            </button>
            {warmOpen && <>
              <WarmupList id={session.id} compact />
              <button style={{...s.addSetBtn, color: warmDone ? colors.paperDim : colors.amber}} onClick={() => { setWarmDone(d => !d); if (!warmDone) setWarmOpen(false); }}>{warmDone ? "Undo" : "Done — start lifting"}</button>
            </>}
          </div>
          {exData.map((ex, ei) => (
            <div key={ei} style={s.exBlock}>
              <div style={s.exBlockHeader}>
                <span style={s.exBlockName}>{ex.name}</span>
                <span style={s.exBlockPlanned}>{ex.sets} × {ex.reps}{ex.rest ? ` · ${ex.rest}s` : ""}</span>
              </div>
              {ex.swappedFrom && <div style={{...s.hint, color: colors.amber, marginTop: 2}}>Swapped for {ex.swappedFrom}</div>}
              {swap && swap.ei === ei
                ? <div style={{margin: "6px 0"}}>
                    <div style={{display: "flex", flexWrap: "wrap", gap: 6}}>
                      {swapOptions(ex).map(n => (
                        <button key={n} style={{...s.addSetBtn, ...swapChip, color: colors.paper}} onClick={() => applySwap(ei, n)}>{n}</button>
                      ))}
                    </div>
                    <div style={{display: "flex", gap: 6, marginTop: 8}}>
                      <input style={{...s.setInput, flex: 1, textAlign: "left", padding: "6px 8px"}}
                        placeholder="Or type another" value={swap.text}
                        onChange={e => setSwap({ ei, text: e.target.value })}
                        onKeyDown={e => { if (e.key === "Enter") applySwap(ei, swap.text); }} />
                      <button style={{...s.addSetBtn, marginTop: 0, width: "auto", padding: "0 12px", color: colors.amber}} onClick={() => applySwap(ei, swap.text)}>Use</button>
                      <button style={{...s.addSetBtn, marginTop: 0, width: "auto", padding: "0 12px", color: colors.paperDim}} onClick={() => setSwap(null)}>Cancel</button>
                    </div>
                  </div>
                : <div style={{display: "flex", gap: 16}}>
                    <button style={{...s.addSetBtn, ...swapLink, color: colors.paperDim}} onClick={() => setSwap({ ei, text: "" })}>⇄ Swap exercise</button>
                    {ex.swappedFrom && <button style={{...s.addSetBtn, ...swapLink, color: colors.paperDim}} onClick={() => applySwap(ei, ex.swappedFrom)}>Undo swap</button>}
                  </div>}
              <div style={s.hint}>{ex.note ? ex.note + ". " : ""}{ex.hint}</div>
              {ex.ramp && !ex.swappedFrom && <div style={{...s.hint, color: colors.paperDim, marginTop: 4}}>Ramp-up{ex.ramp === "db" ? " (per DB)" : ""}: {rampSets(ex.loggedSets[0]?.weight, UNIT, ex.ramp)}</div>}
              <div style={s.setGrid}>
                <div style={s.setGridHeader}><span>Set</span><span>Reps</span><span>Weight</span><span></span><span>✓</span><span></span></div>
                {ex.loggedSets.map((st, si) => (
                  <div key={si} style={{...s.setRow, ...(st.done ? s.setRowDone : {})}}>
                    <span style={s.setNum}>{si + 1}</span>
                    <input style={s.setInput} placeholder={ex.reps} value={st.reps} inputMode="numeric" onChange={e => updateSet(ei, si, "reps", e.target.value)} />
                    <input style={s.setInput} placeholder="0" value={st.weight} inputMode="decimal" onChange={e => updateSet(ei, si, "weight", e.target.value)} />
                    <span style={{...s.unitSel, textAlign:"center"}}>{UNIT}</span>
                    <button style={{...s.doneBtn, ...(st.done ? s.doneBtnActive : {})}} onClick={() => toggleSetDone(ei, si)} aria-label="Set done">{st.done ? "✓" : "○"}</button>
                    <button style={s.removeSetBtn} onClick={() => removeSet(ei, si)} aria-label="Remove set">✕</button>
                  </div>
                ))}
              </div>
              <button style={s.addSetBtn} onClick={() => addSet(ei)}>+ Add set</button>
            </div>
          ))}
          <div style={s.sessionMeta}>
            <div style={s.metaField}>
              <label style={s.metaLabel}>RPE (1–10)</label>
              <input style={{...s.setInput, width: 80}} placeholder="7" value={rpe} inputMode="numeric" onChange={e => setRpe(e.target.value)} />
            </div>
            <div style={s.metaField}>
              <label style={s.metaLabel}>Session notes</label>
              <textarea style={s.notesInput} placeholder="PRs, how it felt, anything to change..." value={notes} onChange={e => setNotes(e.target.value)} rows={2} />
            </div>
          </div>
        </div>
        <div style={s.modalFooter}>
          <button style={s.cancelBtn} onClick={onClose}>Cancel</button>
          <button style={s.saveBtn} onClick={handleSave}>{existing ? "Save changes ✓" : "Save session ✓"}</button>
        </div>
      </div>
    </div>
  );
}

function CoreCard() {
  const b = abBlock();
  return (
    <section style={s.card}>
      <h2 style={s.cardTitle}>Core rotation</h2>
      <p style={s.bodyText}>Every session finishes with one core exercise, each day hitting a different job. They switch to the next variation every 4 weeks. {daysBetween(todayKey(), AB_EPOCH) > 0 ? `First block starts ${prettyDate(AB_EPOCH)}.` : `Next switch: ${prettyDate(abSwitchDate())}.`}</p>
      {[["ua","Upper A"],["la","Lower A"],["ub","Upper B"],["lb","Lower B"],["travel","Hotel gym"]].map(([id, label]) => (
        <div key={id} style={{marginBottom: 10}}>
          <div style={s.miniLabel}>{label} · {AB[id].focus}</div>
          <ul style={s.exList}>
            {AB[id].list.map((v, i) => {
              const on = i === b % AB[id].list.length;
              return <li key={v.name} style={{...s.exItem, ...(on ? { color: colors.amber, fontWeight: 700 } : { color: colors.paperDim })}}><span>{on ? "▶ " : ""}{v.name}</span><span style={s.exSetsReps}>{v.sets} × {v.reps}</span></li>;
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

// ── PLAN TAB ─────────────────────────────────────────────────────
function PlanTab({ openLog }) {
  const [open, setOpen] = useState(null);
  return (
    <div>
      <div style={s.programIntro}>Goal: about 10–12% body fat on a thick, athletic frame. Cut at {UNIT === "kg" ? "0.5–1 kg" : "1–2 lb"} a week for months 1–6, slow to {UNIT === "kg" ? "0.25–0.5 kg" : "0.5–1 lb"} a week until abs show, then lean gain.</div>

      <section style={s.card}>
        <h2 style={s.cardTitle}>Weekly split</h2>
        <table style={s.table}><tbody>
          {[1,2,3,4,5,6,0].map(i => {
            const { d, label } = WEEK[i];
            const isToday = i === new Date().getDay();
            return (
              <tr key={d}>
                <td style={{...s.tdDay, ...(isToday ? { color: colors.paper, fontWeight: 700 } : {})}}>{d}</td>
                <td style={{...s.td, ...(isToday ? { color: colors.amber, fontWeight: 700 } : {})}}>{label}{isToday ? "  ← today" : ""}</td>
              </tr>
            );
          })}
        </tbody></table>
        <p style={{...s.bodyText, marginTop: 12, marginBottom: 0}}>The Today tab follows this schedule by day of the week. Missed a day or training on a different day? Pick any session from the buttons at the bottom of the Today card.</p>
      </section>

      {Object.values(SESSIONS).map(sess => {
        const isOpen = open === sess.id;
        return (
          <div key={sess.id} style={s.cycleBlock}>
            <button style={s.cycleHeader} onClick={() => setOpen(isOpen ? null : sess.id)}>
              <div>
                <div style={s.cycleName}>{sess.label}</div>
                <div style={s.cycleSpan}>{sess.exercises.length} exercises{sess.travel ? " · 3× a week on trips" : ""}</div>
              </div>
              <span style={{color: colors.paperDim}}>{isOpen ? "▲" : "▼"}</span>
            </button>
            {isOpen && (
              <div style={s.phaseBody}>
                <ul style={s.exList}>
                  {sess.exercises.map((ex, i) => (
                    <li key={i} style={s.exItem}><span>{ex.name}</span><span style={s.exSetsReps}>{ex.sets} × {ex.reps}</span></li>
                  ))}
                </ul>
                <div style={s.dayActions}><button style={s.dayActionBtn} onClick={() => openLog(sess.id)}>Log this session</button></div>
              </div>
            )}
          </div>
        );
      })}

      <CoreCard />

      <section style={s.card}>
        <h2 style={s.cardTitle}>Warm-ups</h2>
        <p style={s.bodyText}>About 8 minutes before every session, then ramp-up sets on the first big lift. They're also shown when you start a session.</p>
        {[["Upper days","upper"],["Lower days","lower"],["Hotel gym","travel"]].map(([label, k]) => (
          <div key={k} style={{marginBottom: 12}}>
            <div style={s.miniLabel}>{label}</div>
            <WarmupList id={k === "upper" ? "ua" : k === "lower" ? "la" : "travel"} compact />
          </div>
        ))}
        <div style={s.miniLabel}>Ramp-up sets (bench, squat, trap-bar)</div>
        <p style={{...s.bodyText, margin: 0}}>Empty bar × 10 → 50% × 5 → 70% × 3 → 85% × 1, then your working sets. Low reps so you're warm, not tired. For dumbbell presses: 50% × 10, 75% × 5.</p>
      </section>

      <section style={s.card}>
        <h2 style={s.cardTitle}>Progression</h2>
        <ul style={s.tipList}>
          <li style={s.tipItem}>Double progression: hit the top of the rep range on every set, then add {UNIT === "kg" ? "2.5 kg (upper) or 5 kg (lower)" : "5 lb (upper) or 10 lb (lower)"}. The app flags it.</li>
          <li style={s.tipItem}>Finish most sets with 1–2 reps in the tank; push isolation work closer to failure.</li>
          <li style={s.tipItem}>On a cut, holding strength is a win. Falling strength = more protein or a smaller deficit.</li>
          <li style={s.tipItem}>Deload every 6–8 weeks: half the sets, lighter weight. A trip can be the deload.</li>
        </ul>
      </section>

      <section style={s.card}>
        <h2 style={s.cardTitle}>Cardio</h2>
        <ul style={s.tipList}>
          <li style={s.tipItem}>Steps: 8,000–10,000 every day</li>
          <li style={s.tipItem}>Zone 2: 2 × 25–35 min a week (incline walk, bike, rower), conversational pace</li>
          <li style={s.tipItem}>Optional: 1 hard session a week — 6–10 × 20 s sled or bike sprints (Timer tab). Keep it away from leg days.</li>
        </ul>
      </section>

      <section style={s.card}>
        <h2 style={s.cardTitle}>On the road</h2>
        <ul style={s.tipList}>
          <li style={s.tipItem}>Switch to Travel mode up top. Hotel Gym session 3× a week.</li>
          <li style={s.tipItem}>Eat at maintenance: hold protein, 1 cupped hand of carbs per meal, count dessert or drinks as that meal's carbs.</li>
          <li style={s.tipItem}>Pack protein powder or bars. Flight days: walk the terminal and let steps be the workout.</li>
          <li style={s.tipItem}>First week back: about 80% of your previous weights.</li>
        </ul>
      </section>
      <p style={s.disclaimer}>General guidance, not medical advice. Check with your doctor first if you have a medical condition or take medication.</p>
    </div>
  );
}

// ── LOG TAB ──────────────────────────────────────────────────────
// Plain-text export to paste into a chat with Claude. Weights shown in the current unit.
function buildExport({ sessions, weighins, waist }, sinceTs) {
  const picked = sessions.filter(x => (x.ts || 0) > sinceTs).sort((a, b) => a.date !== b.date ? (a.date < b.date ? -1 : 1) : (a.ts || 0) - (b.ts || 0));
  if (!picked.length) return { text: "", count: 0, newestTs: sinceTs };
  const from = picked[0].date, to = picked[picked.length - 1].date;
  const L = [`TENGBY EXPORT · ${todayKey()} · ${picked.length} session${picked.length === 1 ? "" : "s"} (${from} → ${to}) · weights in ${UNIT}`];
  for (const sess of picked) {
    L.push("", `== ${keyToDate(sess.date).toLocaleDateString("en-US", { weekday: "short" })} ${sess.date} · ${sess.dayLabel}${sess.rpe ? ` · RPE ${sess.rpe}` : ""}`);
    for (const ex of sess.exercises) {
      // A set with an empty reps box still shows (as "no reps entered") so it never drops out
      // unnoticed; only an exercise with no reps on any set is listed as skipped.
      const anyReps = ex.sets.some(st => num(st.reps) !== null);
      const sets = !anyReps ? [] : ex.sets.map(st => {
        const w = num(st.weight), r = num(st.reps);
        const wTxt = w === null ? "BW" : r1(toUnit(w, st.unit || "lb"));
        if (r === null) return `${wTxt}×? (no reps entered${st.done ? "" : ", not ticked"})`;
        return `${wTxt}×${r}${st.done ? "" : " (not ticked)"}`;
      });
      const name = ex.swappedFrom ? `${ex.name} [SWAP for ${ex.swappedFrom}]` : ex.name;
      L.push(`- ${name} (plan ${ex.planned}): ${sets.length ? sets.join(", ") : "skipped"}`);
    }
    if (sess.notes) L.push(`Notes: ${sess.notes.replace(/\s*\n\s*/g, " / ")}`);
  }
  const inRange = obj => Object.keys(obj || {}).filter(k => k >= from && k <= to).sort();
  const wi = inRange(weighins);
  if (wi.length) L.push("", `Weigh-ins (${UNIT}): ${wi.map(k => `${k} ${r1(fromLb(weighins[k]))}`).join(", ")}`);
  const wa = inRange(waist);
  if (wa.length) L.push(`Waist (in): ${wa.map(k => `${k} ${waist[k]}`).join(", ")}`);
  return { text: L.join("\n"), count: picked.length, newestTs: Math.max(...picked.map(x => x.ts || 0)) };
}

async function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy"); ta.remove(); return ok;
  } catch { return false; }
}

function ExportCard({ sessions, weighins, waist, lastExport, setLastExport }) {
  const [msg, setMsg] = useState("");
  const [manual, setManual] = useState(""); // shown in a box if the clipboard is blocked
  const nNew = sessions.filter(x => (x.ts || 0) > lastExport).length;

  const doCopy = async all => {
    const res = buildExport({ sessions, weighins, waist }, all ? -1 : lastExport);
    if (!res.count) { setMsg("No new sessions since your last copy."); setManual(""); return; }
    const ok = await copyText(res.text);
    // only move the marker forward, so "Copy all" never makes "new" skip anything
    if (res.newestTs > lastExport) setLastExport(res.newestTs);
    if (ok) { setManual(""); setMsg(`Copied ${res.count} session${res.count === 1 ? "" : "s"} — paste it into your chat with Claude.`); }
    else { setManual(res.text); setMsg("Couldn't copy automatically — select the text below and copy it."); }
  };

  return (
    <section style={{...s.card, marginTop: 8}}>
      <h2 style={s.cardTitle}>Copy for Claude</h2>
      <p style={s.bodyText}>Copies your sessions as text — swaps, sets, RPE, notes and weigh-ins — to paste into a chat for analysis.</p>
      <div style={{display: "flex", gap: 8}}>
        <button style={s.dayActionBtn} onClick={() => doCopy(false)}>Copy new ({nNew})</button>
        <button style={s.dayActionBtnAlt} onClick={() => doCopy(true)}>Copy all</button>
      </div>
      {msg && <div style={{...s.hint, color: colors.sage, marginTop: 10}}>{msg}</div>}
      {manual && <textarea style={{...s.notesInput, marginTop: 8, width: "100%", boxSizing: "border-box"}} rows={8} readOnly value={manual} onFocus={e => e.target.select()} />}
    </section>
  );
}

function BackupCard({ data, onRestore }) {
  const [msg, setMsg] = useState("");
  const fileRef = useRef(null);
  const nSessions = data.sessions.length, nWeigh = Object.keys(data.weighins).length;

  const doBackup = async () => {
    const json = JSON.stringify({ app: "tengby", version: 1, exported: new Date().toISOString(), ...data }, null, 1);
    const name = `tengby-backup-${todayKey()}.json`;
    try {
      const file = new File([json], name, { type: "application/json" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "Tengby backup" });
        setMsg("Backup shared — save it to Files or send it to yourself.");
        return;
      }
    } catch (e) { if (e && e.name === "AbortError") return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    setMsg("Backup downloaded.");
  };

  const onFile = e => {
    const f = e.target.files && e.target.files[0]; e.target.value = "";
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      let d;
      try { d = JSON.parse(r.result); } catch { d = null; }
      if (!d || d.app !== "tengby" || !Array.isArray(d.sessions)) { setMsg("That file isn't a Tengby backup. Nothing was changed."); return; }
      const res = onRestore(d);
      const total = res.sessions + res.weighins + res.waist + res.food;
      setMsg(total === 0 ? "Everything in that backup is already here. Nothing was changed."
        : `Added ${res.sessions} session${res.sessions === 1 ? "" : "s"}, ${res.weighins} weigh-in${res.weighins === 1 ? "" : "s"}, ${res.waist} waist and ${res.food} food day${res.food === 1 ? "" : "s"}. Nothing already here was changed.`);
    };
    r.readAsText(f);
  };

  return (
    <section style={{...s.card, marginTop: 8}}>
      <h2 style={s.cardTitle}>Backup</h2>
      <p style={s.bodyText}>Everything is saved on this phone only. Deleting the app from your home screen deletes it, so back up first — and now and then anyway.</p>
      <p style={{...s.hint, color: colors.paperDim, margin: "0 0 12px"}}>On this phone: {nSessions} session{nSessions === 1 ? "" : "s"}, {nWeigh} weigh-in{nWeigh === 1 ? "" : "s"}.</p>
      <div style={{display: "flex", gap: 8}}>
        <button style={s.dayActionBtn} onClick={doBackup}>Back up</button>
        <button style={s.dayActionBtnAlt} onClick={() => fileRef.current && fileRef.current.click()}>Restore</button>
      </div>
      <input ref={fileRef} type="file" accept="application/json,.json" style={{display: "none"}} onChange={onFile} />
      <p style={{...s.hint, color: colors.paperDim, margin: "10px 0 0"}}>Restore only adds what's missing from the backup file. It never deletes or overwrites anything already on this phone.</p>
      {msg && <div style={{...s.hint, color: colors.sage, marginTop: 10}}>{msg}</div>}
    </section>
  );
}

function LogTab({ sessions, deleteSession, editSession, backup }) {
  const [expanded, setExpanded] = useState({});
  const [confirm, setConfirm] = useState(null);
  const toggle = id => setExpanded(p => ({ ...p, [id]: !p[id] }));
  if (sessions.length === 0) return <div><div style={s.empty}>No sessions yet. Start one from the Today tab.</div>{backup}</div>;
  const dates = [...new Set(sessions.map(x => x.date))].sort((a, b) => a < b ? 1 : -1);

  return (
    <div>
      {dates.map(date => (
        <div key={date} style={{ marginBottom: 20 }}>
          <h2 style={s.sectionLabel}>{date === todayKey() ? "Today" : prettyDate(date)}</h2>
          {sessions.filter(x => x.date === date).map(session => {
            const isExp = expanded[session.id];
            const vol = session.exercises.reduce((t, ex) => t + ex.sets.reduce((a, st) => a + toLb(num(st.weight) || 0, st.unit) * (num(st.reps) || 0), 0), 0);
            return (
              <div key={session.id} style={s.sessionCard}>
                <div style={s.sessionCardHeader} onClick={() => toggle(session.id)}>
                  <div>
                    <div style={s.sessionCardTitle}>{session.dayLabel}</div>
                    <div style={s.sessionCardMeta}>
                      {vol > 0 && <span style={s.sportTag}>{Math.round(fromLb(vol)).toLocaleString()} {UNIT} volume</span>}
                      {session.rpe && <span style={s.rpeTag}>RPE {session.rpe}</span>}
                    </div>
                  </div>
                  <span style={s.expandChevron}>{isExp ? "▲" : "▼"}</span>
                </div>
                {isExp && (
                  <div style={s.sessionCardBody}>
                    {session.exercises.map((ex, ei) => (
                      <div key={ei} style={s.logExBlock}>
                        <div style={s.logExName}>{ex.name} <span style={s.logExPlanned}>({ex.planned})</span></div>
                        {ex.swappedFrom && <div style={{...s.logExPlanned, color: colors.amber}}>Swapped for {ex.swappedFrom}</div>}
                        <div style={s.logSetsGrid}>
                          {ex.sets.map((st, si) => (
                            <div key={si} style={{ ...s.logSetRow, ...(st.done ? s.logSetDone : {}) }}>
                              <span style={s.setNum}>{si + 1}</span>
                              <span style={s.logCell}>{st.weight ? `${showW(st.weight, st.unit)} ${UNIT}` : "BW"}</span>
                              <span style={s.logCell}>× {st.reps || "—"}</span>
                              <span style={s.logCell}>{st.done ? "✓" : ""}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                    {session.notes && <div style={s.sessionNotes}><span style={s.sessionNotesLabel}>Notes: </span>{session.notes}</div>}
                    {confirm === session.id
                      ? <div style={{display:"flex",gap:8,marginTop:12}}>
                          <button style={{...s.deleteBtn, marginTop:0, background: colors.coral, color: colors.paper}} onClick={() => deleteSession(session.id)}>Yes, delete</button>
                          <button style={{...s.deleteBtn, marginTop:0, color: colors.paperDim, borderColor: colors.line}} onClick={() => setConfirm(null)}>Keep</button>
                        </div>
                      : <div style={{display:"flex",gap:8,marginTop:12}}>
                          {SESSIONS[session.dayId] && <button style={{...s.deleteBtn, marginTop:0, color: colors.amber, borderColor: colors.line}} onClick={() => editSession(session)}>✎ Keep editing</button>}
                          <button style={{...s.deleteBtn, marginTop:0}} onClick={() => setConfirm(session.id)}>Delete session</button>
                        </div>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
      {backup}
    </div>
  );
}

// ── PROGRESS TAB ─────────────────────────────────────────────────
function weekStart(k) { const d = keyToDate(k); const off = (d.getDay() + 6) % 7; d.setDate(d.getDate() - off); return localKey(d); }

function ProgressTab({ weighins, setWeighins, waist, setWaist, sessions }) {
  const today = todayKey();
  const [w, setW] = useState(weighins[today] ? String(r1(fromLb(weighins[today]))) : "");
  const [wa, setWa] = useState("");
  const [saved, setSaved] = useState("");
  const [wView, setWView] = useState("weekly");

  const daily = useMemo(() => Object.entries(weighins).sort(([a], [b]) => a < b ? -1 : 1).map(([date, v]) => ({ x: date, y: r1(fromLb(v)) })), [weighins]);
  const weeks = useMemo(() => {
    const m = {};
    for (const [k, v] of Object.entries(weighins)) { const ws = weekStart(k); (m[ws] = m[ws] || []).push(v); }
    return Object.keys(m).sort().map(ws => ({ week: ws, avg: r1(fromLb(avg(m[ws]))), n: m[ws].length }));
  }, [weighins]);
  const waistList = useMemo(() => Object.entries(waist).sort(([a], [b]) => a < b ? -1 : 1).map(([date, v]) => ({ date, v })), [waist]);

  const saveWeight = () => { const n = num(w); if (n === null) return; const lb = Math.round(toLbFromUnit(n) * 100) / 100; if (lb < 60 || lb > 600) return; setWeighins(p => ({ ...p, [today]: lb })); setSaved("Weight saved"); };
  const saveWaist = () => { const n = num(wa); if (n === null || n < 15 || n > 80) return; setWaist(p => ({ ...p, [today]: n })); setWa(""); setSaved("Waist saved"); };

  // adjustment rule: compare the latest complete-ish week to two weeks before
  const cur = weeks[weeks.length - 1], prev2 = weeks.find(x => x.week === addDays(cur?.week || today, -14));
  const rate = cur && prev2 ? r1((prev2.avg - cur.avg) / 2) : null;
  const lastWaist = waistList[waistList.length - 1];
  const oldWaist = lastWaist ? [...waistList].reverse().find(x => daysBetween(x.date, lastWaist.date) >= 14) : null;
  const waistDown = lastWaist && oldWaist ? lastWaist.v < oldWaist.v : null;
  let verdict = null;
  const rateLb = rate === null ? null : toLbFromUnit(rate); // thresholds below are in lb/week
  if (rate !== null) {
    if (rateLb > 2.5) verdict = { c: colors.coral, t: `Losing ${rate} ${UNIT}/week — too fast. Add 1 cupped hand of carbs to one meal a day.` };
    else if (rateLb >= 1) verdict = { c: colors.sage, t: `Losing ${rate} ${UNIT}/week. On target — change nothing.` };
    else if (rateLb >= 0.5) verdict = { c: colors.amber, t: `Losing ${rate} ${UNIT}/week. Fine for the finish phase; in months 1–6 consider trimming carbs slightly.` };
    else if (waistDown) verdict = { c: colors.sage, t: "Weight steady but waist shrinking — recomp is working. Change nothing." };
    else verdict = { c: colors.coral, t: "Stalled for 2 weeks. Cut 1 cupped hand of carbs from one meal a day, or add 2,000 daily steps." };
  }

  return (
    <div>
      <section style={s.card}>
        <h2 style={s.cardTitle}>Today's weigh-in</h2>
        <div style={s.inlineForm}>
          <input style={{...s.input, marginBottom: 0}} inputMode="decimal" placeholder={`${UNIT}, first thing`} value={w} onChange={e => { setW(e.target.value); setSaved(""); }} />
          <button style={s.smallBtn} onClick={saveWeight}>Save</button>
        </div>
        <div style={{...s.inlineForm, marginTop: 10}}>
          <input style={{...s.input, marginBottom: 0}} inputMode="decimal" placeholder="Waist, inches" value={wa} onChange={e => { setWa(e.target.value); setSaved(""); }} />
          <button style={s.smallBtn} onClick={saveWaist}>Save</button>
        </div>
        {saved && <div style={{...s.hint, color: colors.sage, marginTop: 8}}>✓ {saved}</div>}
      </section>

      <section style={s.card}>
        <div style={s.chartHead}>
          <h2 style={{...s.cardTitle, margin: 0}}>Body weight</h2>
          <Seg value={wView} onChange={setWView} options={[["weekly","Weekly avg"],["daily","Daily"]]} />
        </div>
        {wView === "weekly"
          ? (weeks.length < 2
              ? <p style={s.bodyText}>Weigh in daily. The weekly chart starts once you have two weeks of data{weeks.length ? ` (this week so far: ${weeks[weeks.length - 1].avg} ${UNIT})` : ""}. Switch to Daily to see every weigh-in.</p>
              : <><LineChart points={weeks.map(x => ({ x: x.week, y: x.avg }))} unit={UNIT} color={colors.amber} /><ChangeLine pts={weeks.map(x => ({ x: x.week, y: x.avg }))} unit={UNIT} lowerIsBetter /></>)
          : (daily.length < 2
              ? <p style={s.bodyText}>Two weigh-ins needed for a chart.{daily.length ? ` Latest: ${daily[daily.length - 1].y} ${UNIT}.` : ""}</p>
              : <><LineChart points={daily} unit={UNIT} color={colors.amber} /><ChangeLine pts={daily} unit={UNIT} lowerIsBetter /></>)}
        {verdict && <div style={{...s.verdict, borderColor: verdict.c, color: verdict.c}}>{verdict.t}</div>}
      </section>

      <section style={s.card}>
        <h2 style={s.cardTitle}>Waist</h2>
        {waistList.length < 2
          ? <p style={s.bodyText}>Measure at the navel once a week, same day.{lastWaist ? ` Latest: ${lastWaist.v} in.` : ""}</p>
          : <LineChart points={waistList.map(x => ({ x: x.date, y: x.v }))} unit="in" color={colors.sage} />}
      </section>

      <ExerciseProgress sessions={sessions} />
      <VolumeProgress sessions={sessions} />

      <section style={s.card}>
        <h2 style={s.cardTitle}>Monthly photos</h2>
        <p style={{...s.bodyText, margin: 0}}>Front, side and back in the same light, once a month. You're done cutting when you can see the outline of your abs in normal light and your waist has stopped shrinking.</p>
      </section>
    </div>
  );
}

function Seg({ value, onChange, options }) {
  return (
    <div style={s.seg}>
      {options.map(([v, label]) => (
        <button key={v} onClick={() => onChange(v)} style={{...s.segBtn, ...(value === v ? s.segBtnActive : {})}}>{label}</button>
      ))}
    </div>
  );
}

function ChangeLine({ pts, unit, lowerIsBetter }) {
  const first = pts[0].y, last = pts[pts.length - 1].y, d = r1(last - first);
  const good = lowerIsBetter ? d < 0 : d > 0;
  return (
    <div style={{...s.hint, marginTop: 8, color: d === 0 ? colors.paperDim : good ? colors.sage : colors.coral}}>
      {r1(last).toLocaleString()} {unit} now · {d > 0 ? "+" : ""}{d.toLocaleString()} {unit} since {shortDate(pts[0].x)}
    </div>
  );
}

// per-exercise history: [{ date, top, e1rm, vol, best }] — all weights in lb, deloads skipped
function exerciseHistory(sessions, name) {
  const out = [];
  for (const sess of [...sessions].reverse()) {
    if (sess.deload) continue;
    const ex = sess.exercises.find(e => e.name === name);
    if (!ex) continue;
    let top = null, est = null, vol = 0, best = null;
    for (const st of ex.sets) {
      const w = num(st.weight), r = num(st.reps);
      if (w === null || r === null || r <= 0) continue;
      const lb = toLb(w, st.unit);
      vol += lb * r;
      if (top === null || lb > top) { top = lb; best = `${r1(toUnit(w, st.unit || "lb"))} ${UNIT} × ${r}`; }
      const e = e1rm(lb, r);
      if (est === null || e > est) est = e;
    }
    if (top !== null) out.push({ date: sess.date, top: r1(fromLb(top)), e1rm: Math.round(fromLb(est)), vol: Math.round(fromLb(vol)), best });
  }
  return out;
}

const KEY_LIFTS = ["Barbell Bench Press", "Back Squat", "Trap-Bar Deadlift", "Seated DB Shoulder Press"];

function ExerciseProgress({ sessions }) {
  const logged = useMemo(() => {
    const seen = new Set();
    for (const sess of sessions) for (const ex of sess.exercises) if (ex.sets.some(st => num(st.weight) !== null && num(st.reps) !== null)) seen.add(ex.name);
    const all = [...seen];
    return [...KEY_LIFTS.filter(n => seen.has(n)), ...all.filter(n => !KEY_LIFTS.includes(n)).sort()];
  }, [sessions]);
  const [name, setName] = useState(null);
  const [metric, setMetric] = useState("e1rm");
  const pick = name && logged.includes(name) ? name : logged[0];
  const hist = useMemo(() => pick ? exerciseHistory(sessions, pick) : [], [sessions, pick]);
  const pts = hist.map(h => ({ x: h.date, y: h[metric] }));
  const pr = hist.length ? Math.max(...hist.map(h => h[metric])) : null;
  const metricHelp = {
    e1rm: "Estimated 1-rep max from your best set (weight × reps). Rises with either more weight or more reps — the best single number for strength on a cut.",
    top: "Heaviest weight you used that session.",
    vol: "Weight × reps across every set of this exercise.",
  };

  return (
    <section style={s.card}>
      <h2 style={s.cardTitle}>Lift progress</h2>
      {logged.length === 0
        ? <p style={{...s.bodyText, margin: 0}}>Log a session with weights and reps, and every exercise's trend shows up here.</p>
        : <>
            <select style={{...s.input, fontFamily: "'Inter',sans-serif", fontSize: 15}} value={pick} onChange={e => setName(e.target.value)}>
              {logged.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
            <Seg value={metric} onChange={setMetric} options={[["e1rm","Est. 1RM"],["top","Top weight"],["vol","Volume"]]} />
            <div style={{...s.hint, color: colors.paperDim, margin: "10px 0"}}>{metricHelp[metric]}</div>
            {pts.length > 1
              ? <><LineChart points={pts} unit={UNIT} color={colors.paper} /><ChangeLine pts={pts} unit={UNIT} /></>
              : <p style={{...s.bodyText, margin: 0}}>One session logged so far — the chart appears after the next one.</p>}
            <div style={s.statRow3}>
              <Mini label="Sessions" value={hist.length} />
              <Mini label={metric === "vol" ? "Best volume" : "Best"} value={pr !== null ? `${pr.toLocaleString()}` : "—"} />
              <Mini label="Last best set" value={hist.length ? hist[hist.length - 1].best : "—"} />
            </div>
          </>}
    </section>
  );
}

function Mini({ label, value }) {
  return <div style={s.mini}><span style={{...s.statValue, fontSize: 14}}>{value}</span><span style={s.statLabel}>{label}</span></div>;
}

function VolumeProgress({ sessions }) {
  const [view, setView] = useState("all");
  const weeks = useMemo(() => {
    const m = {};
    for (const sess of sessions) {
      if (sess.deload) continue;
      const ws = weekStart(sess.date);
      const row = m[ws] = m[ws] || { week: ws, all: 0, upper: 0, lower: 0, n: 0 };
      row.n++;
      let v = 0;
      for (const ex of sess.exercises) for (const st of ex.sets) {
        const w = num(st.weight), r = num(st.reps);
        if (w !== null && r !== null) v += toLb(w, st.unit) * r;
      }
      row.all += v;
      if (isLower(sess.dayId)) row.lower += v; else row.upper += v;
    }
    return Object.values(m).sort((a, b) => a.week < b.week ? -1 : 1).slice(-12);
  }, [sessions]);

  return (
    <section style={s.card}>
      <div style={s.chartHead}>
        <h2 style={{...s.cardTitle, margin: 0}}>Weekly volume</h2>
        <Seg value={view} onChange={setView} options={[["all","All"],["upper","Upper"],["lower","Lower"]]} />
      </div>
      {weeks.length === 0
        ? <p style={{...s.bodyText, margin: 0}}>Total weight × reps per week. Shows up once you've logged a session.</p>
        : <>
            <BarChart bars={weeks.map(w => ({ x: w.week, y: Math.round(fromLb(w[view])), n: w.n }))} color={view === "lower" ? colors.sage : colors.amber} />
            <div style={{...s.hint, color: colors.paperDim, marginTop: 8}}>Last 12 weeks, {UNIT}, deloads excluded. On a cut, holding volume steady is a win.</div>
          </>}
    </section>
  );
}

function BarChart({ bars, color }) {
  const W = 320, H = 150, P = { l: 34, r: 6, t: 14, b: 20 };
  const hi = Math.max(1, ...bars.map(b => b.y));
  const slot = (W - P.l - P.r) / bars.length, bw = Math.min(26, slot * 0.7);
  const Y = v => P.t + (1 - v / hi) * (H - P.t - P.b);
  const k = v => v >= 1000 ? `${Math.round(v / 1000)}k` : String(v);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }} role="img" aria-label={`Weekly volume, latest ${bars[bars.length - 1].y} ${UNIT}`}>
      {[hi, hi / 2].map((v, i) => (
        <g key={i}>
          <line x1={P.l} x2={W - P.r} y1={Y(v)} y2={Y(v)} stroke={colors.line} />
          <text x={P.l - 6} y={Y(v) + 4} textAnchor="end" style={s.axisText}>{k(Math.round(v))}</text>
        </g>
      ))}
      <line x1={P.l} x2={W - P.r} y1={Y(0)} y2={Y(0)} stroke={colors.line} />
      {bars.map((b, i) => {
        const x = P.l + i * slot + (slot - bw) / 2, last = i === bars.length - 1;
        return (
          <g key={b.x}>
            <rect x={x} y={Y(b.y)} width={bw} height={Math.max(0, Y(0) - Y(b.y))} rx="2" fill={color} opacity={last ? 1 : 0.55}>
              <title>{`Week of ${shortDate(b.x)}: ${b.y.toLocaleString()} ${UNIT}, ${b.n} session${b.n === 1 ? "" : "s"}`}</title>
            </rect>
            {last && <text x={x + bw / 2} y={Y(b.y) - 4} textAnchor="middle" style={s.axisText}>{k(b.y)}</text>}
          </g>
        );
      })}
      <text x={P.l} y={H - 4} style={s.axisText}>{shortDate(bars[0].x)}</text>
      {bars.length > 1 && <text x={W - P.r} y={H - 4} textAnchor="end" style={s.axisText}>{shortDate(bars[bars.length - 1].x)}</text>}
    </svg>
  );
}

function LineChart({ points, unit, color, small }) {
  const W = 320, H = small ? 70 : 140, P = { l: 34, r: 10, t: 10, b: small ? 8 : 20 };
  const ys = points.map(p => p.y);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (hi - lo < 2) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const X = i => P.l + (points.length === 1 ? 0 : i * (W - P.l - P.r) / (points.length - 1));
  const Y = v => P.t + (hi - v) * (H - P.t - P.b) / (hi - lo);
  const d = points.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }} role="img" aria-label={`Trend, latest ${last.y} ${unit}`}>
      {[hi - pad, lo + pad].map((v, i) => (
        <g key={i}>
          <line x1={P.l} x2={W - P.r} y1={Y(v)} y2={Y(v)} stroke={colors.line} />
          <text x={P.l - 6} y={Y(v) + 4} textAnchor="end" style={s.axisText}>{Math.round(v)}</text>
        </g>
      ))}
      <path d={d} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => <circle key={i} cx={X(i)} cy={Y(p.y)} r={i === points.length - 1 ? 4 : 2.5} fill={color} />)}
      {!small && <>
        <text x={P.l} y={H - 4} style={s.axisText}>{shortDate(points[0].x)}</text>
        <text x={W - P.r} y={H - 4} textAnchor="end" style={s.axisText}>{shortDate(last.x)}</text>
      </>}
    </svg>
  );
}

// ── FOOD TAB ─────────────────────────────────────────────────────
const MEAL_ITEMS = [
  ["protein", "Protein — 2 palms"],
  ["veg", "Vegetables — 2 fists"],
  ["carbs", null],
  ["fat", "Fat — 1 thumb"],
];
const HABITS = [
  ["snack", "Protein snack — shake or 1 palm + fruit"],
  ["steps", "8,000+ steps"],
  ["water", "No liquid calories"],
  ["alcohol", "No alcohol today"],
];

function FoodTab({ food, setFood, sessions }) {
  const today = todayKey();
  const [sel, setSel] = useState(today);
  const isToday = sel === today;
  const trainedThatDay = sessions.some(x => x.date === sel);
  const day = food[sel] || { training: trainedThatDay, checks: {} };
  const training = day.training ?? trainedThatDay;
  const set = patch => setFood(p => ({ ...p, [sel]: { ...day, training, ...patch } }));
  const go = n => setSel(k => { const next = addDays(k, n); return next > today ? today : next; });
  const dayTitle = isToday ? "Today" : sel === addDays(today, -1) ? "Yesterday"
    : keyToDate(sel).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const toggle = key => set({ checks: { ...day.checks, [key]: !day.checks[key] } });
  const total = 3 * MEAL_ITEMS.length + HABITS.length;
  const score = d => d ? Object.values(d.checks || {}).filter(Boolean).length : 0;
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));

  return (
    <div>
      <section style={s.card}>
        <div style={{display: "flex", justifyContent: "space-between", alignItems: "baseline"}}>
          <div style={{display: "flex", alignItems: "center", gap: 10}}>
            <button onClick={() => go(-1)} style={s.dayNavBtn} aria-label="Previous day">‹</button>
            <h2 style={{...s.cardTitle, margin: 0}}>{dayTitle}</h2>
            <button onClick={() => go(1)} disabled={isToday} style={{...s.dayNavBtn, opacity: isToday ? 0.3 : 1}} aria-label="Next day">›</button>
          </div>
          <span style={s.exSetsReps}>{score(day)}/{total}</span>
        </div>
        {!isToday && <button onClick={() => setSel(today)} style={s.backToday}>Back to today</button>}
        <div style={{...s.sportSwitch, padding: "12px 0 4px"}}>
          {[[true, "Training day"], [false, "Rest day"]].map(([v, label]) => (
            <button key={label} onClick={() => set({ training: v })} style={{...s.sportBtn, ...(training === v ? s.sportBtnActive : {})}}>{label}</button>
          ))}
        </div>
        {[1, 2, 3].map(m => (
          <div key={m} style={{ marginTop: 14 }}>
            <div style={s.miniLabel}>Meal {m}</div>
            {MEAL_ITEMS.map(([k, label]) => {
              const key = `m${m}-${k}`;
              const text = label || `Carbs — ${training ? "2 cupped hands" : "1 cupped hand"}`;
              return <Check key={key} on={!!day.checks[key]} label={text} onClick={() => toggle(key)} />;
            })}
          </div>
        ))}
        <div style={{ marginTop: 14 }}>
          <div style={s.miniLabel}>Habits</div>
          {HABITS.map(([k, label]) => <Check key={k} on={!!day.checks[k]} label={label} onClick={() => toggle(k)} />)}
        </div>
      </section>

      <section style={s.card}>
        <h2 style={s.cardTitle}>Last 7 days</h2>
        <div style={s.weekRow}>
          {last7.map(k => {
            const sc = score(food[k]), pct = sc / total;
            return (
              <button key={k} onClick={() => setSel(k)} aria-label={`Edit ${shortDate(k)}`} style={{...s.weekCell, ...s.weekCellBtn, ...(k === sel ? s.weekCellSel : {})}}>
                <div style={s.weekBarWrap}><div style={{...s.weekBar, height: `${Math.max(4, pct * 100)}%`, background: pct >= 0.8 ? colors.sage : pct >= 0.5 ? colors.amber : colors.coral, opacity: sc ? 1 : 0.25}} /></div>
                <span style={s.statLabel}>{keyToDate(k).toLocaleDateString(undefined, { weekday: "narrow" })}</span>
              </button>
            );
          })}
        </div>
        <p style={{...s.bodyText, margin: "10px 0 0"}}>Aim for 80%+ most days. About 3–4 off-plan meals a week is fine — keep the protein even then.</p>
      </section>

      <section style={s.card}>
        <h2 style={s.cardTitle}>Sample training day</h2>
        <ul style={s.tipList}>
          <li style={s.tipItem}><b>Breakfast:</b> 3 eggs + 1 cup egg whites, spinach and peppers, 1 cupped hand of oats with berries</li>
          <li style={s.tipItem}><b>Lunch:</b> 2 palms chicken thigh, big salad, 1 cupped hand rice, 1 thumb olive-oil dressing</li>
          <li style={s.tipItem}><b>Around training:</b> protein shake + banana</li>
          <li style={s.tipItem}><b>Dinner:</b> 2 palms salmon or lean steak, 2 fists roasted veg, 1 cupped hand potatoes</li>
        </ul>
        <p style={{...s.bodyText, margin: "8px 0 0"}}>Rest days: drop the banana and the oats or rice. Roughly 2,400–2,600 kcal and 180–200 g protein — the weekly check-in in Progress does the fine-tuning.</p>
      </section>
    </div>
  );
}

function Check({ on, label, onClick }) {
  return (
    <button style={s.checkRow} onClick={onClick} aria-pressed={on}>
      <span style={{ ...s.checkbox, ...(on ? s.checkboxDone : {}) }}>{on ? "✓" : ""}</span>
      <span style={{ ...s.checkLabel, ...(on ? { color: colors.sage } : {}) }}>{label}</span>
    </button>
  );
}

// ── TIMER TAB (conditioning intervals) ───────────────────────────
const PRESETS = [
  { name: "Bike Sprints",  work: 20, rest: 40, rounds: 8 },
  { name: "Sled Push",     work: 20, rest: 60, rounds: 6 },
  { name: "Rower Intervals", work: 30, rest: 30, rounds: 10 },
  { name: "Tabata",        work: 20, rest: 10, rounds: 8 },
];

function TimerTab({ pendingPreset, onConsumePreset }) {
  const [workSec, setWorkSec] = useState(20);
  const [restSec, setRestSec] = useState(40);
  const [rounds, setRounds]   = useState(8);
  const [running, setRunning] = useState(false);
  const [phase, setPhase]     = useState("work");
  const [round, setRound]     = useState(1);
  const [remaining, setRemaining] = useState(20);
  const intervalRef = useRef(null);

  useEffect(() => {
    if (!pendingPreset) return;
    const p = PRESETS.find(pr => pr.name === pendingPreset);
    if (p) { setRunning(false); setPhase("work"); setRound(1); setWorkSec(p.work); setRestSec(p.rest); setRounds(p.rounds); setRemaining(p.work); }
    onConsumePreset();
  }, [pendingPreset]);

  useEffect(() => { if (!running) setRemaining(phase === "work" ? workSec : restSec); }, [workSec, restSec]);

  const reset = useCallback(() => { setRunning(false); setPhase("work"); setRound(1); setRemaining(workSec); if (intervalRef.current) clearInterval(intervalRef.current); }, [workSec]);

  useEffect(() => {
    if (!running) { if (intervalRef.current) clearInterval(intervalRef.current); return; }
    intervalRef.current = setInterval(() => {
      setRemaining(r => {
        if (r > 1) return r - 1;
        buzz();
        setPhase(prev => {
          if (prev === "work") return "rest";
          setRound(rd => { const n = rd + 1; if (n > rounds) setRunning(false); return n; });
          return "work";
        });
        return 0;
      });
    }, 1000);
    return () => clearInterval(intervalRef.current);
  }, [running, rounds]);

  useEffect(() => { if (remaining === 0 && running) setRemaining(phase === "work" ? workSec : restSec); }, [phase]);

  const done = round > rounds;
  const ringColor = phase === "work" ? colors.amber : colors.coral;
  const total = phase === "work" ? workSec : restSec;
  const pct = Math.max(0, Math.min(1, remaining / Math.max(1, total)));

  return (
    <div>
      <p style={s.programIntro}>Rest between lifting sets runs automatically when you tick a set. This timer is for conditioning.</p>
      <section style={s.timerCard}>
        <div style={s.timerStatusRow}>
          <span style={{ ...s.phasePill, background: phase === "work" ? colors.amber : colors.coral, color: colors.ink }}>{done ? "complete" : phase}</span>
          <span style={s.roundText}>Round {Math.min(round, rounds)} / {rounds}</span>
        </div>
        <div style={s.ringWrap}>
          <svg width="220" height="220" viewBox="0 0 220 220">
            <circle cx="110" cy="110" r="98" fill="none" stroke={colors.line} strokeWidth="10"/>
            <circle cx="110" cy="110" r="98" fill="none" stroke={ringColor} strokeWidth="10" strokeLinecap="round"
              strokeDasharray={2*Math.PI*98} strokeDashoffset={2*Math.PI*98*(1-pct)}
              transform="rotate(-90 110 110)" style={{ transition: "stroke-dashoffset 0.95s linear" }}/>
          </svg>
          <div style={s.ringCenter}><div style={s.clockText}>{done ? "Done" : fmtClock(remaining)}</div></div>
        </div>
        <div style={s.timerButtons}>
          {!running
            ? <button style={s.primaryBtn} onClick={() => { if (done) reset(); setRunning(true); }}>{round===1&&phase==="work"&&remaining===workSec?"Start":"Resume"}</button>
            : <button style={s.secondaryBtn} onClick={() => setRunning(false)}>Pause</button>}
          <button style={s.ghostBtn} onClick={reset}>Reset</button>
        </div>
      </section>
      <section style={s.card}>
        <h2 style={s.cardTitle}>Presets</h2>
        <div style={s.presetGrid}>
          {PRESETS.map(p => (
            <button key={p.name} disabled={running} style={{ ...s.presetBtn, opacity: running ? .5 : 1 }}
              onClick={() => { setWorkSec(p.work); setRestSec(p.rest); setRounds(p.rounds); setPhase("work"); setRound(1); setRemaining(p.work); }}>
              <span style={s.presetName}>{p.name}</span>
              <span style={s.presetDetail}>{p.work}s / {p.rest}s × {p.rounds}</span>
            </button>
          ))}
        </div>
      </section>
      <section style={s.card}>
        <h2 style={s.cardTitle}>Interval settings</h2>
        <div style={s.row3}>
          <NumberField label="Work (sec)" value={workSec} onChange={setWorkSec} disabled={running}/>
          <NumberField label="Rest (sec)" value={restSec} onChange={setRestSec} disabled={running}/>
          <NumberField label="Rounds"     value={rounds}  onChange={setRounds}  disabled={running}/>
        </div>
        {running && <div style={s.lockNote}>Pause to edit settings.</div>}
      </section>
    </div>
  );
}

function NumberField({ label, value, onChange, disabled }) {
  return (
    <div style={s.smallInputWrap}>
      <label style={s.miniLabel}>{label}</label>
      <input style={{ ...s.input, opacity: disabled ? .5 : 1 }} inputMode="numeric" value={value} disabled={disabled}
        onChange={e => { const v = e.target.value.replace(/[^0-9]/g,""); onChange(v===""?0:parseInt(v,10)); }}/>
    </div>
  );
}

// ── DESIGN TOKENS ─────────────────────────────────────────────────
// Vice City night: deep indigo sky, sunset orange, ocean teal, neon pink for warnings.
const colors = {
  mat:"#140B24", matDeep:"#1E1135", paper:"#FFF3EA", paperDim:"#B6A6CF",
  amber:"#FF8A3D", sage:"#22D3C5", coral:"#FF3D8B", line:"rgba(255,243,234,0.12)", ink:"#1A0B22",
  sunset:"linear-gradient(100deg,#FFB347 0%,#FF7A3D 45%,#FF3D8B 100%)",
};

const bebas = "'Bebas Neue','Inter',sans-serif";
const mono = "'JetBrains Mono',monospace";

const s = {
  app:{minHeight:"100vh",background:"transparent",color:colors.paper,fontFamily:"'Inter',sans-serif",paddingBottom:48},
  header:{position:"sticky",top:0,zIndex:5,background:"linear-gradient(180deg,#2A1247 0%,#1E1135 100%)",borderBottom:"2px solid transparent",borderImage:`${colors.sunset} 1`,paddingTop:"max(18px, env(safe-area-inset-top))"},
  headerInner:{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"0 20px"},
  wordmark:{fontFamily:bebas,fontSize:34,letterSpacing:"0.08em",margin:0,fontStyle:"italic",background:colors.sunset,WebkitBackgroundClip:"text",backgroundClip:"text",color:"transparent",textShadow:"0 0 18px rgba(255,61,139,0.35)"},
  dateChip:{fontFamily:mono,fontSize:12,color:colors.sage,letterSpacing:"0.04em"},
  unitToggle:{display:"inline-flex",background:colors.mat,border:`1px solid ${colors.line}`,borderRadius:20,padding:2},
  unitToggleBtn:{background:"transparent",border:"none",borderRadius:20,color:colors.paperDim,fontFamily:mono,fontSize:12,fontWeight:700,padding:"5px 10px",cursor:"pointer"},
  unitToggleOn:{background:colors.sunset,color:colors.ink},
  sportSwitch:{display:"flex",gap:8,padding:"12px 20px 0"},
  sportBtn:{flex:1,background:colors.mat,border:`1px solid ${colors.line}`,borderRadius:20,color:colors.paperDim,fontFamily:bebas,fontSize:15,letterSpacing:"0.04em",padding:"9px 0",cursor:"pointer",minHeight:40},
  sportBtnActive:{background:colors.sunset,color:colors.ink,border:"1px solid transparent"},
  tabs:{display:"flex",gap:0,marginTop:12,padding:"0 8px",overflowX:"auto"},
  tabBtn:{flex:"1 0 auto",padding:"12px 8px",background:"transparent",border:"none",borderBottom:`3px solid transparent`,color:colors.paperDim,fontFamily:bebas,fontSize:15,letterSpacing:"0.04em",cursor:"pointer",whiteSpace:"nowrap"},
  tabBtnActive:{color:colors.amber,borderBottom:`3px solid ${colors.coral}`},
  main:{maxWidth:480,margin:"0 auto",padding:"20px 16px 0"},
  card:{background:colors.matDeep,border:`1px solid ${colors.line}`,borderRadius:10,boxShadow:"0 8px 24px rgba(0,0,0,0.25)",padding:18,marginBottom:18},
  cardTitle:{fontFamily:bebas,fontSize:20,letterSpacing:"0.05em",margin:"0 0 14px",color:colors.paper},
  bodyText:{fontSize:14,color:colors.paperDim,lineHeight:1.5,margin:"0 0 12px"},
  tipList:{margin:0,paddingLeft:18},
  tipItem:{fontSize:14,color:colors.paper,lineHeight:1.55,marginBottom:7},
  disclaimer:{fontSize:12,color:colors.paperDim,fontStyle:"italic",lineHeight:1.5},
  input:{width:"100%",background:colors.mat,border:`1px solid ${colors.line}`,borderRadius:3,color:colors.paper,fontFamily:mono,fontSize:16,padding:"11px 12px",marginBottom:12,boxSizing:"border-box"},
  inlineForm:{display:"flex",gap:8},
  smallBtn:{background:colors.sunset,color:colors.ink,border:"none",borderRadius:3,fontFamily:bebas,fontSize:16,letterSpacing:"0.05em",padding:"0 18px",cursor:"pointer",minHeight:44},
  row3:{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:10},
  smallInputWrap:{display:"flex",flexDirection:"column"},
  miniLabel:{fontSize:11,textTransform:"uppercase",letterSpacing:"0.08em",color:colors.paperDim,marginBottom:6},
  hint:{fontSize:12,color:colors.sage,lineHeight:1.4,fontFamily:mono},
  primaryBtn:{width:"100%",background:colors.sunset,color:colors.ink,border:"none",borderRadius:3,fontFamily:bebas,fontSize:17,letterSpacing:"0.05em",padding:"13px 0",cursor:"pointer"},
  secondaryBtn:{flex:1,background:colors.coral,color:colors.paper,border:"none",borderRadius:3,fontFamily:bebas,fontSize:17,letterSpacing:"0.05em",padding:"13px 0",cursor:"pointer"},
  ghostBtn:{flex:1,background:"transparent",color:colors.paperDim,border:`1px solid ${colors.line}`,borderRadius:3,fontFamily:bebas,fontSize:17,letterSpacing:"0.05em",padding:"13px 0",cursor:"pointer"},
  sectionLabel:{fontFamily:bebas,fontSize:16,letterSpacing:"0.06em",color:colors.paperDim,margin:"0 0 10px"},
  empty:{color:colors.paperDim,fontSize:14,border:`1px dashed ${colors.line}`,borderRadius:4,padding:"24px 18px"},
  // TODAY
  statRow:{display:"grid",gridTemplateColumns:"repeat(4,minmax(0,1fr))",gap:8,marginBottom:18},
  stat:{display:"flex",flexDirection:"column",alignItems:"center",gap:2,background:colors.matDeep,border:`1px solid ${colors.line}`,borderRadius:4,padding:"10px 4px",cursor:"pointer",color:colors.paper},
  statValue:{fontFamily:mono,fontSize:17,fontWeight:700,color:colors.paper},
  statLabel:{fontSize:10,color:colors.paperDim,textTransform:"uppercase",letterSpacing:"0.06em",textAlign:"center"},
  doneCard:{textAlign:"center",padding:"22px 18px",background:"linear-gradient(160deg,#3A1450 0%,#1E1135 70%)",borderColor:"rgba(255,61,139,0.45)"},
  doneTitle:{fontFamily:bebas,fontSize:44,letterSpacing:"0.06em",fontStyle:"italic",margin:"0 0 6px",lineHeight:1,background:colors.sunset,WebkitBackgroundClip:"text",backgroundClip:"text",color:"transparent"},
  doneSess:{fontFamily:bebas,fontSize:18,letterSpacing:"0.05em",color:colors.sage},
  doneNote:{fontSize:13,color:colors.sage,marginBottom:14,fontFamily:mono},
  pickRow:{display:"flex",alignItems:"center",gap:8,marginTop:14,flexWrap:"wrap"},
  chipBtn:{background:"transparent",border:`1px solid ${colors.line}`,borderRadius:20,color:colors.paper,fontFamily:bebas,fontSize:14,letterSpacing:"0.04em",padding:"7px 14px",cursor:"pointer"},
  // PLAN
  programIntro:{fontSize:13.5,color:colors.paperDim,lineHeight:1.5,marginBottom:18},
  table:{width:"100%",borderCollapse:"collapse"},
  td:{fontSize:14,padding:"6px 0",borderBottom:`1px solid ${colors.line}`},
  tdDay:{fontFamily:mono,fontSize:12.5,color:colors.amber,padding:"6px 0",width:56,borderBottom:`1px solid ${colors.line}`},
  cycleBlock:{border:`1px solid ${colors.line}`,borderRadius:4,marginBottom:12,overflow:"hidden"},
  cycleHeader:{width:"100%",display:"flex",justifyContent:"space-between",alignItems:"center",background:colors.matDeep,border:"none",padding:"14px 16px",cursor:"pointer",textAlign:"left"},
  cycleName:{fontFamily:bebas,fontSize:19,letterSpacing:"0.05em",color:colors.amber},
  cycleSpan:{fontFamily:mono,fontSize:11,color:colors.sage,marginTop:2},
  phaseBody:{padding:"4px 14px 14px",background:colors.matDeep},
  checkbox:{width:24,height:24,flexShrink:0,borderRadius:"50%",border:`1px solid ${colors.paperDim}`,background:"transparent",color:colors.ink,fontSize:13,lineHeight:"22px",textAlign:"center",display:"inline-block"},
  checkboxDone:{background:colors.sage,border:`1px solid ${colors.sage}`,color:colors.ink},
  checkRow:{display:"flex",alignItems:"center",gap:12,width:"100%",background:"transparent",border:"none",borderBottom:`1px solid ${colors.line}`,padding:"10px 0",cursor:"pointer",textAlign:"left",minHeight:44},
  checkLabel:{fontSize:14,color:colors.paper},
  exList:{listStyle:"none",margin:0,padding:0},
  exItem:{display:"flex",justifyContent:"space-between",gap:10,fontSize:14,padding:"6px 0",borderBottom:`1px solid ${colors.line}`},
  exSetsReps:{fontFamily:mono,fontSize:12.5,color:colors.amber,whiteSpace:"nowrap"},
  dayActions:{display:"flex",gap:8,marginTop:14},
  dayActionBtn:{flex:1,background:colors.sunset,color:colors.ink,border:"none",borderRadius:3,fontFamily:bebas,fontSize:17,letterSpacing:"0.05em",padding:"12px 0",cursor:"pointer"},
  dayActionBtnAlt:{flex:1,background:"transparent",color:colors.paper,border:`1px solid ${colors.paperDim}`,borderRadius:3,fontFamily:bebas,fontSize:17,letterSpacing:"0.05em",padding:"12px 0",cursor:"pointer"},
  // PROGRESS
  verdict:{marginTop:14,border:"1px solid",borderRadius:4,padding:"10px 12px",fontSize:13.5,lineHeight:1.45},
  axisText:{fontFamily:mono,fontSize:10,fill:colors.paperDim},
  liftHead:{display:"flex",justifyContent:"space-between",gap:10,fontSize:14,marginBottom:6},
  chartHead:{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,marginBottom:14,flexWrap:"wrap"},
  seg:{display:"inline-flex",border:`1px solid ${colors.line}`,borderRadius:20,overflow:"hidden"},
  segBtn:{background:"transparent",border:"none",color:colors.paperDim,fontFamily:bebas,fontSize:14,letterSpacing:"0.04em",padding:"6px 12px",cursor:"pointer"},
  segBtnActive:{background:colors.sunset,color:colors.ink},
  statRow3:{display:"grid",gridTemplateColumns:"repeat(3,minmax(0,1fr))",gap:8,marginTop:14},
  mini:{display:"flex",flexDirection:"column",alignItems:"center",gap:2,background:colors.mat,border:`1px solid ${colors.line}`,borderRadius:4,padding:"8px 4px",textAlign:"center"},
  warmToggle:{width:"100%",display:"flex",justifyContent:"space-between",alignItems:"center",background:"transparent",border:`1px solid ${colors.line}`,borderRadius:3,color:colors.amber,fontFamily:bebas,fontSize:15,letterSpacing:"0.04em",padding:"9px 12px",cursor:"pointer",marginBottom:8},
  // FOOD
  weekRow:{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",gap:8},
  weekCell:{display:"flex",flexDirection:"column",alignItems:"center",gap:6},
  weekCellBtn:{background:"none",border:"1px solid transparent",borderRadius:8,padding:"4px 0",cursor:"pointer",font:"inherit",color:"inherit"},
  weekCellSel:{borderColor:colors.line},
  dayNavBtn:{background:"none",border:"none",color:"inherit",fontSize:24,lineHeight:1,padding:"0 4px",cursor:"pointer"},
  backToday:{background:"none",border:"none",color:colors.sage,padding:"6px 0 0",cursor:"pointer",font:"inherit",fontSize:13},
  weekBarWrap:{height:60,width:"100%",maxWidth:28,background:colors.mat,borderRadius:3,display:"flex",alignItems:"flex-end",overflow:"hidden"},
  weekBar:{width:"100%",borderRadius:3},
  // MODAL
  overlay:{position:"fixed",inset:0,background:"rgba(0,0,0,0.75)",zIndex:100,display:"flex",alignItems:"flex-end",justifyContent:"center"},
  modal:{background:colors.matDeep,borderRadius:"12px 12px 0 0",width:"100%",maxWidth:500,maxHeight:"94vh",display:"flex",flexDirection:"column"},
  modalHeader:{display:"flex",alignItems:"flex-start",justifyContent:"space-between",padding:"18px 18px 14px",borderBottom:`1px solid ${colors.line}`},
  modalTitle:{fontFamily:bebas,fontSize:20,letterSpacing:"0.05em",color:colors.paper},
  modalSub:{fontSize:12,color:colors.sage,marginTop:3,fontFamily:mono},
  closeBtn:{background:"transparent",border:`1px solid ${colors.line}`,borderRadius:"50%",color:colors.paperDim,width:34,height:34,cursor:"pointer",fontSize:13,flexShrink:0},
  restBar:{display:"flex",alignItems:"center",gap:10,padding:"10px 18px",color:colors.ink,fontFamily:bebas,fontSize:16,letterSpacing:"0.04em"},
  restClock:{marginLeft:"auto",fontFamily:mono,fontSize:20,fontWeight:700},
  restSkip:{background:"rgba(0,0,0,0.15)",border:"none",borderRadius:3,color:colors.ink,fontFamily:bebas,fontSize:14,padding:"6px 12px",cursor:"pointer"},
  modalBody:{flex:1,overflowY:"auto",padding:"0 18px 8px"},
  modalFooter:{display:"flex",gap:10,padding:"14px 18px max(24px, env(safe-area-inset-bottom))",borderTop:`1px solid ${colors.line}`},
  cancelBtn:{flex:1,background:"transparent",color:colors.paperDim,border:`1px solid ${colors.line}`,borderRadius:3,fontFamily:bebas,fontSize:16,letterSpacing:"0.04em",padding:"12px 0",cursor:"pointer"},
  saveBtn:{flex:2,background:colors.sunset,color:colors.ink,border:"none",borderRadius:3,fontFamily:bebas,fontSize:16,letterSpacing:"0.04em",padding:"12px 0",cursor:"pointer"},
  exBlock:{paddingBottom:16,marginBottom:16,borderBottom:`1px solid ${colors.line}`},
  exBlockHeader:{display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:10,padding:"14px 0 4px"},
  exBlockName:{fontFamily:bebas,fontSize:17,letterSpacing:"0.04em",color:colors.paper},
  exBlockPlanned:{fontSize:11,color:colors.sage,fontFamily:mono,whiteSpace:"nowrap"},
  setGrid:{display:"flex",flexDirection:"column",gap:4,marginTop:8},
  setGridHeader:{display:"grid",gridTemplateColumns:"26px 1fr 1fr 52px 36px 24px",gap:6,fontSize:10,textTransform:"uppercase",letterSpacing:"0.07em",color:colors.paperDim,padding:"0 0 4px",borderBottom:`1px solid ${colors.line}`},
  setRow:{display:"grid",gridTemplateColumns:"26px 1fr 1fr 52px 36px 24px",gap:6,alignItems:"center",padding:"3px 0"},
  setRowDone:{opacity:0.55},
  setNum:{fontFamily:mono,fontSize:12,color:colors.sage,textAlign:"center"},
  setInput:{background:colors.mat,border:`1px solid ${colors.line}`,borderRadius:3,color:colors.paper,fontFamily:mono,fontSize:16,padding:"8px 8px",width:"100%",minWidth:0},
  unitSel:{background:colors.mat,border:`1px solid ${colors.line}`,borderRadius:3,color:colors.paperDim,fontFamily:mono,fontSize:13,padding:"8px 2px",width:"100%"},
  doneBtn:{background:"transparent",border:`1px solid ${colors.line}`,borderRadius:"50%",color:colors.paperDim,width:34,height:34,cursor:"pointer",fontSize:13,padding:0},
  doneBtnActive:{background:colors.sage,border:`1px solid ${colors.sage}`,color:colors.ink},
  removeSetBtn:{background:"transparent",border:"none",color:colors.paperDim,cursor:"pointer",fontSize:13,padding:0},
  addSetBtn:{marginTop:10,background:"transparent",border:`1px dashed ${colors.line}`,borderRadius:3,color:colors.sage,fontFamily:mono,fontSize:12,padding:"8px 0",width:"100%",cursor:"pointer"},
  sessionMeta:{paddingTop:4},
  metaField:{marginBottom:12},
  metaLabel:{fontSize:11,textTransform:"uppercase",letterSpacing:"0.08em",color:colors.paperDim,display:"block",marginBottom:6},
  notesInput:{width:"100%",background:colors.mat,border:`1px solid ${colors.line}`,borderRadius:3,color:colors.paper,fontFamily:"'Inter',sans-serif",fontSize:16,padding:"10px 12px",resize:"vertical",boxSizing:"border-box"},
  // LOG
  sessionCard:{background:colors.matDeep,border:`1px solid ${colors.line}`,borderRadius:4,marginBottom:10,overflow:"hidden"},
  sessionCardHeader:{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"14px 16px",cursor:"pointer"},
  sessionCardTitle:{fontFamily:bebas,fontSize:17,letterSpacing:"0.04em",color:colors.paper},
  sessionCardMeta:{display:"flex",gap:6,marginTop:5,flexWrap:"wrap"},
  sportTag:{fontSize:11,background:"rgba(255,138,61,0.16)",color:colors.amber,padding:"2px 7px",borderRadius:10,fontFamily:mono},
  rpeTag:{fontSize:11,background:"rgba(255,61,139,0.18)",color:colors.coral,padding:"2px 7px",borderRadius:10,fontFamily:mono},
  expandChevron:{color:colors.paperDim,fontSize:13},
  sessionCardBody:{padding:"0 16px 16px",borderTop:`1px solid ${colors.line}`},
  logExBlock:{paddingTop:12},
  logExName:{fontFamily:bebas,fontSize:15,letterSpacing:"0.03em",color:colors.paper,marginBottom:6},
  logExPlanned:{fontSize:11,color:colors.sage,fontFamily:mono,fontWeight:"normal"},
  logSetsGrid:{display:"flex",flexDirection:"column"},
  logSetRow:{display:"grid",gridTemplateColumns:"26px 1fr 1fr 24px",gap:6,padding:"5px 0",borderBottom:`1px solid ${colors.line}`},
  logSetDone:{background:"rgba(34,211,197,0.08)"},
  logCell:{fontSize:13,fontFamily:mono,color:colors.paper},
  sessionNotes:{marginTop:12,fontSize:13,color:colors.paperDim,fontStyle:"italic",lineHeight:1.5},
  sessionNotesLabel:{color:colors.amber,fontStyle:"normal",fontWeight:600},
  deleteBtn:{marginTop:12,background:"transparent",border:`1px solid rgba(255,61,139,0.35)`,borderRadius:3,color:colors.coral,fontFamily:mono,fontSize:12,padding:"8px 12px",cursor:"pointer"},
  // TIMER
  timerCard:{background:colors.matDeep,border:`1px solid ${colors.line}`,borderRadius:4,padding:22,marginBottom:18,display:"flex",flexDirection:"column",alignItems:"center"},
  timerStatusRow:{width:"100%",display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10},
  phasePill:{fontFamily:bebas,fontSize:13,letterSpacing:"0.08em",textTransform:"uppercase",padding:"4px 10px",borderRadius:20},
  roundText:{fontFamily:mono,fontSize:13,color:colors.paperDim},
  ringWrap:{position:"relative",width:220,height:220,margin:"10px 0 18px"},
  ringCenter:{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center"},
  clockText:{fontFamily:mono,fontSize:44,color:colors.paper,fontWeight:700},
  timerButtons:{display:"flex",gap:10,width:"100%"},
  lockNote:{marginTop:4,fontSize:12,color:colors.paperDim,fontStyle:"italic"},
  presetGrid:{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10},
  presetBtn:{display:"flex",flexDirection:"column",alignItems:"flex-start",gap:4,background:colors.mat,border:`1px solid ${colors.line}`,borderRadius:3,padding:"10px 12px",cursor:"pointer",textAlign:"left"},
  presetName:{fontFamily:bebas,fontSize:15,letterSpacing:"0.03em",color:colors.paper},
  presetDetail:{fontFamily:mono,fontSize:11,color:colors.amber},
};

const css = `
@import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;700&display=swap');
*{box-sizing:border-box;}
body{margin:0;background:${colors.mat} radial-gradient(120% 60% at 50% 0%,#3A1450 0%,${colors.mat} 60%) no-repeat;background-attachment:fixed;}
input:focus,select:focus,textarea:focus,button:focus-visible{outline:2px solid ${colors.amber};outline-offset:1px;}
button{transition:opacity 0.15s ease;-webkit-tap-highlight-color:transparent;}
button:hover{opacity:0.88;}
button:disabled{cursor:default;}
::placeholder{color:${colors.paperDim};opacity:0.6;}
::-webkit-scrollbar{width:4px;}::-webkit-scrollbar-thumb{background:${colors.line};border-radius:2px;}
@media (prefers-reduced-motion: reduce){*{transition:none!important;}}
`;
