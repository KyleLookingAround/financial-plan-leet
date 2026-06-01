# CLAUDE.md — working notes for this repo

Context for Claude Code working on **The Plan**, a single-file UK FIRE planner.
Read this before editing.

## The one rule that matters

**The engine is verified maths. Never change engine behaviour without re-verifying it.**

The whole project was built by writing the financial engine as pure functions, testing the
numbers in Node (including cross-checking closed-form formulas against brute-force
simulations), and only then wiring up the UI. Keep that discipline:

```bash
node verify.mjs   # extracts the engine from index.html, node --checks it, cross-checks the maths
```

A change is not done until `verify.mjs` is green and you've sanity-checked the affected
scenario numbers. If you change a formula, add or update a check in `verify.mjs`.

## File layout

- `index.html` — the entire app. Self-contained, no dependencies, no build.
- `verify.mjs` — extracts the engine from `index.html` and runs maths checks in Node.
- `README.md` — user-facing overview and assumptions.

## Architecture (inside `index.html`)

Single `<script>` block, two clearly separated layers:

### 1. Engine — pure, deterministic, no DOM
- `simulate(cfg)` — month-by-month sim from `startAge` to `horizonAge`. Two phases:
  - **Accumulation** (age < `retireAge`): pots grow; contributions added; LISA contributions
    **stop and redirect to the ISA once a home is owned** (the LISA is a deposit pot); optional
    house purchase; optional **banking of pay rises** (the real, above-inflation part of each
    raise is added to the ISA contribution at each year boundary).
  - **Decumulation** (age ≥ `retireAge`): no contributions; pots grow; spending (inflating,
    × `retireSpendMult`) is withdrawn from the **largest accessible pot first**; the **state
    pension** offsets the withdrawal from `statePensionAge`; mortgage keeps being paid until its
    term ends; optional **equity release** draws an age-scaled fraction of home equity from
    `equityReleaseAge`. Sets `ranDry` if accessible pots can't cover spend (the bridge failed).
    - **Pension drawdown is taxed.** ISA/cash/LISA draws are tax-free; pension draws are grossed
      up — 25% tax-free, the rest at the household marginal rate (`householdMarginalRate`, two
      equal earners, thresholds inflation-indexed). `f.taxYTD` accumulates taxable income within
      each tax year (state pension + 75% of pension drawn) so the cumulative marginal calculation
      gives the correct *annual* tax regardless of monthly timing. The state pension is taxable.
  - **Stochastic returns.** If `cfg.returnSeq` (array of annual equity returns by year index) is
    supplied, equity pots grow at that year's rate instead of the flat `annualReturn`; cash stays
    at `cashReturn`. This is the hook the Monte Carlo engine uses.
  - Returns `{years[], fiAge, purchase, ranDry}`; each year snapshot has pots, `total`,
    `liquidNow` (ISA+cash), `homeEquity`, `fiNumber`, `reached`, `netWorth`, `yearsFromNow`.
- `requiredPot(age, spend)` — the FI target. If `dieWithZero`: present value of an inflating
  spend stream depleting to £0 by `deathAge`, **net of the state pension** (ordinary annuity,
  end-of-year convention — this exact convention was verified against brute force, do not
  "simplify" it to a start-of-year sum). Else: `spend / 0.04` (4% perpetuity).
- `reached` = `total ≥ fiNumber` **and** `accessible ≥ bridgeNeed` (spend × years to 57).
  The bridge is the binding constraint for early retirement and the reason locked pots
  (pension/LISA) can over-grow — see "the accessibility trap" below.
- `runPlan(cfg)` — the orchestrator the UI calls:
  1. Pass 1: `simulate` with `retireAge:null` → find earliest `reached` age = `R`.
  2. If `dieWithZero`: binary-search `retireSpendMult` so the pot depletes to ~£0 at `deathAge`
     without `ranDry` (this yields the **sustainable retirement spend**).
  3. Run the central glide retiring at `R`, plus `monteCarlo(cfg, R, solvedMult)` for the band.
  Returns `{central, mc, retireAge, solvedMult, estate}`.
- `monteCarlo(cfg, R, mult, opts)` — runs `opts.trials` (default 250) sims with Gaussian random
  annual returns (`opts.vol` default 0.15) via a **seeded** PRNG (`mulberry32` → deterministic, so
  it's verifiable). Returns `{successRate, band[{age,yearsFromNow,p10,p50,p90}], trials}`.
  `successRate` = fraction of futures that don't `ranDry`. The chart's shaded region is the
  p10–p90 band; the old deterministic cautious/optimistic glides are gone.

### 2. UI — everything else
- `readCfg()` reads every input into a `cfg` object. **If you add an input, add it here and to
  `save()`/`applySaved()`.**
- `recompute()` is the central render: called on every input change, it runs `runPlan` and
  redraws. Charts are hand-built SVG (no chart library): `drawTrajectory`, `drawComposition`.
- `defl(value, years)` deflates nominal → today's money; the display toggle switches this off.
- `generatePlan()` builds the printable written plan from `window._last`.

## Domain invariants — keep these true

- **LISA**: £4,000/yr contribution cap, +25% bonus, **locked to 60**, penalty-free for a
  first home ≤ £450k. It is treated as a **house-deposit pot**: once owning, stop contributing
  and redirect that money to the S&S ISA.
- **Pension** accessible from **57**, **ISA/cash** accessible anytime — this split *is* the
  bridge problem. Early retirement is gated by accessible money, not total wealth.
- **Mortgage**: 4.5× income borrowing cap; LTV-banded rates; amortises over the term; keeps
  being paid in early retirement until cleared.
- **Money**: everything nominal internally; the UI deflates to today's money for display.
  Spending, rent, running costs, and the state pension all inflate at `inflation`.

## The accessibility trap (the project's main insight — preserve it)

With the pension/LISA locked until 57/60, building enough **accessible** ISA money to bridge
to those ages forces the locked pots to keep growing. Combined with the state pension covering
late life, this can leave a large **stranded estate** that can't be spent down — so you "die
with £X" by accident. The fix the tool surfaces is **more accessible (ISA) money relative to
locked pots** (e.g. by banking raises into the ISA). The verdict line flags a stranded estate;
don't remove that. Banking raises matters as much for *being able to spend* the money as for
retiring early.

## Gotchas

- **Persistence.** `save()`/`load()`/reset auto-detect the environment: they use the host
  `window.storage` API (`get`/`set`/`delete`, async) when present (Claude.ai artifact), and fall
  back to `localStorage` otherwise (GitHub Pages / plain browser). Originally the artifact had no
  `localStorage`, hence the host API; the fallback keeps both working from the one file.
- **No `<form>` elements / no external JS.** Inputs are plain `<input>`s with event handlers.
- **Fonts** load from Google Fonts with a serif fallback; offline, it falls back gracefully.
- **The engine is inlined**, so there's no separate module to import — `verify.mjs` extracts it
  by slicing the `<script>` text between the engine start marker and the `STATE` section. If you
  move those boundaries, update `verify.mjs`'s slice markers.
- **Two-pass cost**: `runPlan` runs several full simulations (probe + spend solve + 3 glides).
  It's fine for a lifetime of monthly steps, but avoid adding more nested full-sim searches in
  the hot path without thought.

## Definition of done for any engine change

1. `node verify.mjs` passes (`node --check` + maths cross-checks).
2. Spot-check the FI age and sustainable spend for the banking-renting and owner cases look sane.
3. No `NaN`/`Infinity` in any year snapshot.
4. Open `index.html` and confirm charts rise then deplete toward zero and nothing throws.
