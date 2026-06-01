# The Plan — a route to financial independence

A single-file, dependency-free FIRE (Financial Independence, Retire Early) planner.
It models accumulation and **decumulation** — saving a pot up, then drawing it down
to **£0 by a chosen age** — using UK-specific rules (LISA bonus and cap, pension and
LISA access ages, 4.5× income mortgage lending, first-time-buyer reliefs, state pension).

Open `index.html` in any browser. No build step, no server, no dependencies.

## What it does

- Projects four pots (Stocks & Shares ISA, Cash ISA/savings, Lifetime ISA, Pension)
  plus home equity from today to a death age.
- Finds the **earliest feasible retirement age** subject to two real constraints:
  1. **Total** wealth is enough to fund spending to death (depletion to zero), and
  2. **Accessible** wealth (ISA + cash) can **bridge** the years before pension (57) and LISA (60) unlock.
- Solves the **sustainable retirement spend** that depletes the pot to ~£0 by the death age,
  so the charts rise to retirement then fall to zero.
- Models buying a character property (deposit incl. penalty-free LISA, LTV-banded rate,
  amortising mortgage), **banking pay rises** (hold lifestyle flat, invest each raise),
  **equity release** (no-heirs assumption), and **state pension**.
- Stress-tests the plan with a **Monte Carlo** pass: hundreds of randomised return
  sequences give a 10th–90th percentile wealth band and a **survival probability** (how
  often the plan lasts to the death age without running dry), surfacing sequence-of-returns risk.
- Models **income tax on pension drawdown** (25% tax-free, the rest at the household
  marginal rate; ISA/cash/LISA withdrawals are tax-free), so spendable wealth isn't overstated.
- Shows a trajectory chart (with the Monte Carlo band and a hover readout), a pot-composition
  chart (the bridge made visible), a year-by-year table to the death age, scenario
  comparison, and a printable written plan.

## The financial model (default assumptions)

| Assumption | Default | Notes |
|---|---|---|
| Investment growth (nominal) | 6.7% | selectable: 4.5% / 6.7% / 8.0% |
| Return volatility (Monte Carlo) | 15% annual | Gaussian draws around the central return; cash held steady |
| Cash growth | 3.4% | |
| Inflation (CPI) | 2.5% | spending and the state pension inflate at this |
| Pay-rise rate (if banking raises) | 4% | the real, above-inflation part is invested |
| Safe withdrawal rate (perpetuity mode only) | 4% | used only if "die with £0" is off |
| LISA | £4,000/yr cap, +25% bonus, locked to 60 | usable penalty-free for a first home ≤ £450k |
| Pension | access from 57 | employer + employee as one monthly figure; **drawdown taxed** — 25% tax-free, rest at the household marginal rate (bands inflation-indexed) |
| Mortgage | 4.5× income cap, 25-yr term, LTV-banded rates 4.1–5.4% | |
| State pension | £23,000/yr household, from 68 | today's money; halve for a single earner |
| Death age | 90 | the "die with £0" horizon |

All figures are shown in **today's money** by default (a toggle switches to nominal/future pounds).

> The model is a projection, not regulated financial advice. The central glide assumes a
> steady return; the Monte Carlo band and survival figure show how a *bad order* of returns
> can break an otherwise-funded plan. A die-with-zero plan calibrated to the median path is,
> by construction, roughly a coin-flip against sequence risk — a cash buffer and trimming
> spending after a bad year are how you lift the survival figure.

## Architecture

One file, two layers:

- **Engine** (top of the `<script>` block): pure, deterministic functions — `simulate(cfg)`
  runs a month-by-month accumulation→decumulation simulation; `runPlan(cfg)` orchestrates
  the two-pass logic (find retirement age, solve sustainable spend, run central/cautious/optimistic).
  No DOM access — this is the part that must stay correct and verifiable.
- **UI** (rest of the `<script>`): reads inputs into a `cfg`, calls `runPlan`, renders the
  hand-rolled SVG charts, the table, the headline cards, and the written plan. Persists inputs
  via the host's storage API.

See `CLAUDE.md` for the full architecture notes, invariants, and the verification workflow.

## Development

There is no build. To change behaviour you edit `index.html` directly. **But** the engine
maths must be re-verified after any change to it:

```bash
node verify.mjs
```

This extracts the engine from `index.html`, runs `node --check`, and cross-checks the
depletion maths against an independent brute-force drawdown simulation — plus the pension-tax
drag, the marginal-rate bands, and Monte Carlo determinism. Keep it green.

CI runs `verify.mjs` on every push and pull request (`.github/workflows/verify.yml`).

## Hosting on GitHub Pages

`index.html` works as-is. Persistence auto-detects its environment: it uses the host's
`window.storage` API when present (Claude.ai) and falls back to `localStorage` otherwise, so
figures and saved scenarios persist between visits on Pages with no change needed.

A workflow (`.github/workflows/pages.yml`) deploys the app on every push to `main`. Enable it
once under **Settings → Pages → Source: GitHub Actions**.

## ⚠️ Before making the repo public

`index.html` ships with **real personal financial figures as the default input values**
(pot balances, household income, monthly spending, rent). If this repo is public, those
defaults are public. Either keep the repo **private**, or replace the defaults with
round placeholder numbers (see the "Pots today", "Going in each month", "Spending each
month", and income fields in the input panel) before pushing.
