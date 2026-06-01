#!/usr/bin/env node
// verify.mjs — guards the financial engine in index.html.
// 1. extracts the engine from the single-file app
// 2. node --syntax-checks the whole inlined script
// 3. cross-checks the closed-form depletion maths against an independent brute-force drawdown
// 4. sanity-checks headline scenarios for NaNs and plausible results
//
// Usage:  node verify.mjs
// Exit code 0 = all good, 1 = something failed.

import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { execSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const HTML = "index.html";
const fail = (m) => { console.error("✗ " + m); process.exitCode = 1; };
const ok = (m) => console.log("✓ " + m);

const html = readFileSync(HTML, "utf8");

// --- pull the whole inlined script and syntax-check it ---
const script = html.match(/<script>([\s\S]*)<\/script>/);
if (!script) { fail("no <script> block found in " + HTML); process.exit(1); }
writeFileSync(".script.check.js", script[1]);
try {
  execSync("node --check .script.check.js", { stdio: "pipe" });
  ok("inlined script syntax OK");
} catch (e) {
  fail("syntax error in inlined script:\n" + e.stderr?.toString());
} finally {
  try { unlinkSync(".script.check.js"); } catch {}
}

// --- slice out just the engine (pure, DOM-free) so we can import and run it ---
// Boundaries: from the PENSION_ACCESS_AGE constant up to the STATE section.
const startMarker = "const PENSION_ACCESS_AGE";
const endMarker = "function recompute()";
const s = script[1].indexOf(startMarker);
const e = script[1].indexOf(endMarker);
if (s < 0 || e < 0 || e <= s) {
  fail("could not locate engine slice markers — update startMarker/endMarker in verify.mjs");
  process.exit(1);
}
const engineSrc = script[1].slice(s, e) + "\nexport { simulate, runPlan, monteCarlo, householdMarginalRate };\n";
writeFileSync(".engine.mjs", engineSrc);

let engine;
try {
  engine = await import(pathToFileURL(process.cwd() + "/.engine.mjs").href + "?t=" + Date.now());
  ok("engine module loads");
} catch (err) {
  fail("engine failed to load: " + err.message);
  try { unlinkSync(".engine.mjs"); } catch {}
  process.exit(1);
}
const { simulate, runPlan, monteCarlo, householdMarginalRate } = engine;

// --- independent brute-force depletion: does `pot` at `age` last to `death` and end ~0? ---
const INFL = 0.025, RET = 0.067, START = 27;
function bruteTerminal(pot, age, spend0, death, spToday, spa) {
  let p = pot, spend = spend0;
  const spNom0 = spToday * Math.pow(1 + INFL, age - START);
  for (let a = age; a < death; a++) {
    p *= (1 + RET);
    const sp = a >= spa ? spNom0 * Math.pow(1 + INFL, a - age) : 0;
    p -= (spend - sp);
    spend *= (1 + INFL);
  }
  return p;
}
// the engine's requiredPot must equal the pot whose brute-force terminal is ~0
function bruteRequired(age, spend0, death, spToday, spa) {
  let lo = 0, hi = 5e6;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (bruteTerminal(mid, age, spend0, death, spToday, spa) > 0) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

// Re-implement the engine's requiredPot expectation via a 1-year, contribution-free sim probe.
// Simplest robust check: build a cfg that retires immediately and confirm the depletion glide
// from a pot equal to requiredPot ends near zero. We approximate requiredPot by reading the
// first-year snapshot's fiNumber for a frozen-spend config.
const base = {
  startAge: START, targetAge: 55, horizonAge: 91, gross: 90000,
  isa: 0, cash: 0, lisa: 0, pension: 0,
  cISA: 0, cLISA: 0, cCash: 0, cPension: 0,
  living: 0, rent: 0, ownRunning: 0,
  annualReturn: RET, cashReturn: 0.034, inflation: INFL, contribGrowth: 0,
  mortgageTermYears: 25, firstTimeBuyer: true, buyHouse: null,
  useEquityRelease: false, equityReleaseAge: 60, bankRaises: false, raiseRate: 0.04,
  dieWithZero: true, deathAge: 90, statePensionAnnual: 0, statePensionAge: 68, retireSpendMult: 1,
};

// Check requiredPot (read off year-0 snapshot fiNumber) matches brute force, across cases.
let maxErr = 0;
for (const [spend, death, sp] of [[50000, 90, 0], [50000, 90, 23000], [55000, 95, 23000], [45000, 85, 11500]]) {
  // put the whole "spend" into living so annualSpend == spend, with no housing
  const cfg = { ...base, living: spend / 12, deathAge: death, statePensionAnnual: sp };
  const y0 = simulate({ ...cfg, retireAge: null }).years[0];
  const want = bruteRequired(START, spend, death, sp, 68);
  const err = Math.abs(y0.fiNumber - want) / want;
  maxErr = Math.max(maxErr, err);
  if (err > 0.005) fail(`requiredPot off for spend=${spend} death=${death} sp=${sp}: engine £${Math.round(y0.fiNumber)} vs brute £${Math.round(want)} (${(err*100).toFixed(2)}%)`);
}
if (maxErr <= 0.005) ok(`depletion maths matches brute force (max error ${(maxErr*100).toFixed(3)}%)`);

// --- realistic scenario sanity: no NaNs, plausible retirement age, glide ends near zero ---
const real = {
  ...base,
  isa: 2345, cash: 3557, lisa: 16155, pension: 33000,
  cISA: 60, cLISA: 333, cCash: 30, cPension: 830,
  living: 3250, rent: 922, ownRunning: 470,
  statePensionAnnual: 23000, bankRaises: true,
};
const plan = runPlan(real);
if (!plan.retireAge || plan.retireAge < 40 || plan.retireAge > 70) fail(`implausible retirement age: ${plan.retireAge}`); else ok(`banking-renting retires at ${plan.retireAge}, spend mult ${plan.solvedMult.toFixed(2)}`);
let nan = false;
for (const s of plan.central.years) for (const k of ["total","netWorth","cash","isa","lisa","pension"]) if (!Number.isFinite(s[k])) nan = true;
if (nan) fail("NaN/Infinity in central glide"); else ok("no NaN/Infinity in central glide");
const finalToday = plan.central.years.at(-1).total / Math.pow(1 + INFL, real.deathAge - START);
if (finalToday > 50000) console.log(`  note: banking glide ends with ~£${Math.round(finalToday).toLocaleString()} (today's money) — stranded-estate territory, expected to be small here`);
else ok(`banking glide depletes to ~£${Math.round(finalToday).toLocaleString()} (today's money)`);

// --- pension is taxed on the way out: a pension-funded retirement should outlast less than an
//     identical ISA-funded one (ISA draws are tax-free; pension draws gross up for income tax) ---
function terminalFundedBy(pot) {
  const cfg = {
    ...base, startAge: 60, retireAge: 60, deathAge: 85, horizonAge: 86,
    living: 4000, rent: 0, ownRunning: 0, statePensionAnnual: 0,
    dieWithZero: false, retireSpendMult: 1, [pot]: 1200000,
  };
  return simulate(cfg).years.at(-1).total;
}
const isaTerm = terminalFundedBy("isa"), penTerm = terminalFundedBy("pension");
if (!(isaTerm - penTerm > 10000))
  fail(`pension tax not biting: ISA-funded ends £${Math.round(isaTerm)}, pension-funded £${Math.round(penTerm)} (expected pension lower by the income tax drag)`);
else ok(`pension withdrawals taxed: pension-funded ends £${Math.round((isaTerm-penTerm)/1000)}k below ISA-funded over 25y`);

// marginal-rate bands (household = two equal earners; thresholds at inflFactor=1)
const mrOK = householdMarginalRate(0,1)===0 && householdMarginalRate(20000,1)===0 &&
             householdMarginalRate(60000,1)===0.20 && householdMarginalRate(160000,1)===0.40 &&
             householdMarginalRate(300000,1)===0.45;
if (!mrOK) fail("household marginal-rate bands wrong"); else ok("household marginal-rate bands correct");

// --- Monte Carlo: deterministic for a fixed seed, success in [0,1], coherent percentile band ---
const mc1 = monteCarlo(real, plan.retireAge, plan.solvedMult, { trials: 200 });
const mc2 = monteCarlo(real, plan.retireAge, plan.solvedMult, { trials: 200 });
if (mc1.successRate !== mc2.successRate) fail("Monte Carlo not deterministic for a fixed seed");
else if (!(mc1.successRate >= 0 && mc1.successRate <= 1)) fail(`Monte Carlo success rate out of range: ${mc1.successRate}`);
else if (mc1.band.length !== plan.central.years.length) fail("Monte Carlo band length doesn't match the glide");
else if (mc1.band.some(b => b.p10 > b.p90)) fail("Monte Carlo band inverted (p10 > p90)");
else ok(`Monte Carlo deterministic, ${Math.round(mc1.successRate*100)}% of futures survive, band coherent`);

try { unlinkSync(".engine.mjs"); } catch {}

if (process.exitCode) console.error("\nFAILED — see above.");
else console.log("\nAll checks passed.");
