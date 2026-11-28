# PNG Squeeze — v9 (png-squeeze-01-run-20261127)

[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/rommya85/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/rommya85/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

Lossless PNG re-encoder for the make.fun bounty
[Squeeze screenshots into the smallest PNG](https://make.fun/bounty/png-squeeze-01-run-20261127):
it reads 8 screenshots (1280×720 RGBA) and writes the smallest possible lossless PNG
for each, inside 60 seconds, with Node 22 and no network.

## v9 — restoring zopfli on i003 (practice score 764,781)

v8 **scored 761,438 on the server** (rank 356, no timeout) at 34.2–34.7 s local;
the live #100 cutoff has climbed to 793,284, so v8 still sits ~31.8 points
below it. v9 spends the last measured lever: **zopfli restored on i003
(+3.3 pts, +3.3–4.3 s), 37.9–40.2 s local, 764,781 points** (+3,343 over
v8's 761,438). i003 alone shrinks 98,672 → 94,344 bytes (−4,328).

That is exactly v3's level (37.1 s local, which passed the server grade) —
and the honest risk: at the measured server factor of 1.28×–1.62×, v9 grades
in ~49–65 s. At the low factor it passes with ~9–11 s to spare; at the high
factor it times out and scores zero. v9's mean local runtime (38.7 s) is 1.6 s
slower than v3's proven 37.1 s, so the timeout risk is real and materially
higher than v3's was. If it times out, v8 (761,438, already scored) can be
restored for free via the final-entry PUT.

Everything else is v8: zopfli on i001 (2 iterations), i002, i004, i005, i008
(1 iteration); form selection by level-6 deflate rank, filter ranking by
level-4/deflate-with-Z_FILTERED, throttled custom engine (loopCap 32, maxChain
128, 1 iteration, grid 8), viterbi only on i002/i003/i004/i008, zlib-9 variants
only on i008, no `minsum`, and the embedded `@gfx/zopfli` 1.0.15 WebAssembly
module (Apache-2.0, base64 in `main.ts`, instantiated synchronously with no
glue and no network).

Nothing is left to restore: after i003, zopfli runs on six of the eight
instances; i006 and i007 are the big rich/alpha streams whose zopfli cost
(i007 alone ~37 s) can never fit the wall.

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
| i003 | 94,344 | 750.380 |
| i004 | 96,066 | 753.857 |
| i005 | 14,412 | 818.669 |
| i006 | 169,818 | 722.350 |
| i007 | 60,890 | 701.871 |
| i008 | 22,231 | 780.458 |

Total 514,284 bytes, mean **764.781 points**. The house baseline
(fixed-paeth 1.0.0) scores 420,399. Still ~28.5 points below the live #100 cutoff
(793,284) — the remaining gap is zopfli iterations on the big streams, which
the 60 s wall cannot afford on this sandbox.
