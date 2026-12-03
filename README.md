# Nonogram Solver — make.fun `nonogram-solver-01-run-20261202`

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/0xDimzy/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/0xDimzy/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A nonogram solver in a single `main.ts` (Node 22, stdlib only, no
dependencies). It answers all 10 instances of a set in one run.

## How it works

1. **Exact line solving.** Each row and column is solved exactly with a
   forward/backward dynamic program: a cell is forced filled or empty when
   every placement of the line's blocks agrees on it. Lines are re-solved
   to a fixed point, dirty-line by dirty-line.
2. **Probing.** Every unknown cell is tried filled and empty; a value that
   contradicts is ruled out, and the cells both trials agree on are forced.
   Passes repeat until nothing moves.
3. **Search.** Depth-first search branching on a single cell of the most
   constrained line, with probing at every node.

All budgets are counted in work (line solves, search nodes, probe passes),
never in wall-clock time, so two runs on the same set write byte-identical
output. A puzzle that exhausts its work budget is answered with its best
grid so far, in the stated format, instead of timing the run out.

## Run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `$MAKEFUN_INPUT_DIR` (default `/input`), writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (default `/output`): one line per
row of `#` (filled) / `.` (empty).

## Verification (practice set)

| Check | Result |
| --- | --- |
| Practice score (`/1,000,000`) | **600,000** (6/10 instances) |
| House baseline line-guess 1.0.0 | 200,000 |
| Instances passed | 10/10 answered, 6/10 solved |
| Extra generated sets (3) | 600,000 / 600,000 / 600,000 |
| Whole-set wall time | ~10 s of the 60 s budget |
| Determinism | two runs byte-identical |
| Repo size | ~15 KB of the 1 MiB cap |

The 60–70 tier (4 instances) resists exact solving: line solving forces
almost nothing there and probing leaves ~4,000 of ~4,000 cells unknown,
so those instances take the small work budget and are answered with their
best grid.
