# PNG Squeeze — v7 (png-squeeze-01-run-20261127)

[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/rommya85/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/rommya85/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

Lossless PNG re-encoder for the make.fun bounty
[Squeeze screenshots into the smallest PNG](https://make.fun/bounty/png-squeeze-01-run-20261127):
it reads 8 screenshots (1280×720 RGBA) and writes the smallest possible lossless PNG
for each, inside 60 seconds, with Node 22 and no network.

## v7 — spending v6's wall headroom (practice score 758,545)

v6 scored 753,044 in practice and **passed the server grade** (30.6 s local, ~40 s
on the server), while v5 (761,660) timed out at ~47 s local — so the wall, not
the bytes, is the binding constraint, and v6's grade leaves ~20 s of server
headroom. v7 spends that headroom on the two cheapest measured
points-per-second items, still inside the 33 s local budget: **31.7 s local,
758,545 points** (+5,501 over v6's 753,044).

What changed vs v6 (one variable: the runtime budget, spent):

- Zopfli WASM restored on i008 (+4.8 pts, +1.0 s net) — the best
  points-per-second of any restoration measured (i004 +2.9/+1.7 s and
  i003 +3.3/+3.3 s were also measured; restoring i003+i004 together costs
  +6.0 s and does not fit the budget).
- Zopfli run at 2 iterations on i001 (+0.7 pts, ~0 s net): probed on i001's
  real filtered stream, the wasm call's 7th argument is numiterations
  (1→2 saves 116 B for +0.67 s; 5 iterations saves 275 B for +3.4 s and
  15 only 324 B for +12.3 s). 2 iterations on i005 (+0.6 pts, +2.1 s) was
  also measured and rejected — it pushes the runtime to 33.8 s, over budget.

Everything else is v6: form selection by level-6 deflate rank, filter ranking by
level-4/deflate-with-Z_FILTERED, throttled custom engine (loopCap 32, maxChain 128,
1 iteration, grid 8), viterbi only on i002/i003/i004/i008, zlib-9 variants only
on i008, no `minsum`, and the embedded `@gfx/zopfli` 1.0.15 WebAssembly module
(Apache-2.0, base64 in `main.ts`, instantiated synchronously with no glue and
no network).

## Run

```sh
node main.ts
```

Reads the screenshots from `MAKEFUN_INPUT_DIR` (or `/input`) and writes the
re-encoded PNGs to `MAKEFUN_OUTPUT_DIR` (or `/output`). Node 22, standard library
only, deterministic: the same input always writes the same bytes.

## Per-instance practice scores (grade-local, process driver)

| id | bytes | points |
|----|------:|-------:|
| i001 | 10,555 | 813.887 |
| i002 | 45,968 | 776.778 |
| i003 | 98,672 | 723.637 |
| i004 | 99,904 | 730.707 |
| i005 | 14,412 | 818.669 |
| i006 | 169,818 | 722.350 |
| i007 | 60,890 | 701.871 |
| i008 | 22,231 | 780.458 |

Total 522,450 bytes, mean **758.545 points**. The house baseline
(fixed-paeth 1.0.0) scores 420,399. Still ~33 points below the live #100 cutoff
(791,592) — the remaining gap is zopfli iterations on the big streams, which
the 60 s wall cannot afford on this sandbox.
