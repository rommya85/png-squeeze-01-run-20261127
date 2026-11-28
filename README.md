# PNG Squeeze — v8 (png-squeeze-01-run-20261127)

[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/rommya85/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/rommya85/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

Lossless PNG re-encoder for the make.fun bounty
[Squeeze screenshots into the smallest PNG](https://make.fun/bounty/png-squeeze-01-run-20261127):
it reads 8 screenshots (1280×720 RGBA) and writes the smallest possible lossless PNG
for each, inside 60 seconds, with Node 22 and no network.

## v8 — restoring zopfli on i004 (practice score 761,438)

v7 scored 758,545 in practice and **passed the server grade** (31.7 s local,
~41 s on the server); v3 passed at 37.1 s local and v5 timed out at ~47 s —
so the server runs 1.28×–1.62× slower than this VM, and v7's grade proved
~19 s of server headroom. v8 spends it on the next-cheapest measured
restoration: **zopfli restored on i004 (+2.9 pts, +2.5 s net), 34.2–34.7 s
local, 761,438 points** (+2,893 over v7's 758,545).

That is 0.7 s over the old 33 s local budget, but still 2.4–2.9 s under v3's
proven 37.1 s — at the measured server factor v8 grades in ~44–56 s, inside
the 60 s wall. The variant was pre-measured as v7f (760.732 at 33.7–33.8 s
without v7's i001 2-iteration gain); v8 keeps that gain, so it scores the
full +2.9. Measured, not guessed: i004 was +2.9 pts on its own and +2.9 on
top of i008, so the restoration is additive.

Everything else is v7: zopfli on i001 (2 iterations), i002, i005, i008
(1 iteration); form selection by level-6 deflate rank, filter ranking by
level-4/deflate-with-Z_FILTERED, throttled custom engine (loopCap 32, maxChain
128, 1 iteration, grid 8), viterbi only on i002/i003/i004/i008, zlib-9 variants
only on i008, no `minsum`, and the embedded `@gfx/zopfli` 1.0.15 WebAssembly
module (Apache-2.0, base64 in `main.ts`, instantiated synchronously with no
glue and no network).

Rejected, measured: restoring zopfli on i003 (+3.3 pts, +3.3–4.3 s) would push
v8 to ~37 s local — v3's exact level, a coin flip at the worst server factor;
not taken while a timeout scores zero.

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
| i004 | 96,066 | 753.857 |
| i005 | 14,412 | 818.669 |
| i006 | 169,818 | 722.350 |
| i007 | 60,890 | 701.871 |
| i008 | 22,231 | 780.458 |

Total 518,612 bytes, mean **761.438 points**. The house baseline
(fixed-paeth 1.0.0) scores 420,399. Still ~31 points below the live #100 cutoff
(792,620) — the remaining gap is zopfli iterations on the big streams, which
the 60 s wall cannot afford on this sandbox.
