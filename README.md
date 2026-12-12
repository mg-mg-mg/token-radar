# mg-mg-mg/token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mg-mg-mg/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mg-mg-mg/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Fieldwork is a token launch radar: it reads one sealed snapshot of 758 DefiLlama protocols and ranks the 193 that record no token by an implied token market cap. The estimate is built only from the snapshot's own figures — TVL × the median cap/TVL of comparable tokens that already trade × a bounded seven-day growth factor × a tracking-age factor — and every row carries an evidence score and a four-step, costed farm plan. The dashboard is a static page: a ranked board, a filter, a detail view for each protocol, and a valuation you can trace from the median to the final dollar.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

`main.ts` (Node 22, standard library only) writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and `out/dossier.json`. To render it locally, open `out/dashboard/index.html` in a browser: no server, no network, no framework.

`scripts/capture.mjs` recaptures the three screenshots from a built output with headless Chromium.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
