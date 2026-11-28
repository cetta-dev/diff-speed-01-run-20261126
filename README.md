# Diff two texts faster — make.fun entry (local, not submitted)

Faster drop-in for makefun-diff 1.0.0. `solve.js` exports `run(input)` =
the reference's patch of `input {old, new}`; `main.ts` is the house driver
(reads `/input/cases.json`, writes `/output/answers.json`).

Speed ideas: lines interned to integer ids in one shared Map, Myers
frontier as two Int32Arrays, only the winning move + reached oldPos kept
per (d, diagonal) in triangular typed arrays, script rebuilt by backtracking.

Verified locally: byte-identical to the reference on all 4 practice cases
and on 3,400 fuzz cases; ~2× the baseline's speed on the practice set on
this machine (0.68–0.76 s vs 1.45–1.53 s per pass over the 4 cases).
