# PNG Squeeze — v6 (png-squeeze-01-run-20261127)

[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/rommya85/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/rommya85/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

Lossless PNG re-encoder for the make.fun bounty
[Squeeze screenshots into the smallest PNG](https://make.fun/bounty/png-squeeze-01-run-20261127):
it reads 8 screenshots (1280×720 RGBA) and writes the smallest possible lossless PNG
for each, inside 60 seconds, with Node 22 and no network.

## v6 — the runtime-budget version (practice score 753,044)

v5 scored 761,660 in practice but **timed out on the server grade**: 47 s on this VM
is over the 60 s wall on the server's 1-CPU sandbox, while v3 (37 s) and v2 (32 s)
passed — so the server runs ~1.3× slower than this VM and the wall, not the bytes,
is the binding constraint. v6 buys the wall back at the lowest point cost measured
on the practice set: **30.6 s local, 753,044 points** (+22,592 over v4's 730,452).

What changed vs v5 (one variable: the runtime budget):

- Viterbi strip filter only where it wins (i002, i003, i004, i008) — its per-row
  deflate search costs ~5.4 s across the set.
- zlib-9 fallback variants only on i008 (the one instance where a non-default
  variant wins, by 683 B); a single level-9 variant everywhere else.
- Zopfli WASM kept only on i001, i002, i005 (best points per net second);
  i003 and i004 fall back to the custom engine.
- Custom engine throttled on its five instances: loopCap 32, maxChain 128,
  1 iteration, block-splitting grid 8. The `minsum` filter is dropped (it never
  wins a stage-2 pick).

Everything else is v5: form selection by level-6 deflate rank, filter ranking by
level-4/deflate-with-Z_FILTERED, dynamic block splitting, and the embedded
`@gfx/zopfli` 1.0.15 WebAssembly module (Apache-2.0, base64 in `main.ts`,
instantiated synchronously with no glue and no network).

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
| i001 | 10,671 | 808.179 |
| i002 | 45,968 | 776.778 |
| i003 | 98,672 | 723.637 |
| i004 | 99,904 | 730.707 |
| i005 | 14,412 | 818.669 |
| i006 | 169,818 | 722.350 |
| i007 | 60,890 | 701.871 |
| i008 | 23,771 | 742.160 |

Total 524,106 bytes, mean **753.044 points**. The house baseline
(fixed-paeth 1.0.0) scores 420,399. Still ~30 points below the live #100 cutoff
(782.802) — the remaining gap is zopfli iterations the 60 s wall cannot afford
on this sandbox.
