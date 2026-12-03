// Nonogram solver: exact line solving to a fixed point, full probing
// (every unknown cell tried both ways, the cells both trials agree on
// forced, a value that contradicts ruled out), then depth-first search
// branching on a single cell of the most constrained line.
// Deterministic: all budgets are counted in work (line solves, DFS
// nodes), never in wall-clock time, so two runs on the same set produce
// byte-identical output. A puzzle that exhausts its work budget is
// answered with its best grid so far (valid format, scores 0 for that
// instance) instead of timing out the whole run.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const U = 0; // unknown
const F = 1; // filled
const E = 2; // empty

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Search budget per puzzle, counted in DFS nodes (deterministic).
const NODE_LIMIT = 5000;
// Probe passes per settle call (deterministic).
const PROBE_PASSES = 50;
// Line solves per puzzle (deterministic work budget; aborts the search
// on puzzles too hard for exact solving so the run stays in budget).
// The large tier (a side of 60+) never solves exactly even at 1M work,
// so it gets a small budget; smaller puzzles get a large one — practice's
// hardest solvable medium puzzle needs ~151k.
const WORK_LIMIT_SMALL = 250000;
const WORK_LIMIT_LARGE = 60000;

// Work counter and the current puzzle's limit, reset per puzzle.
let work = 0;
let workLimit = WORK_LIMIT_SMALL;

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0]!.split(' ').map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width: width!,
    height: height!,
    rows: lines.slice(1, 1 + height!).map(clue),
    cols: lines.slice(1 + height!, 1 + height! + width!).map(clue),
  };
}

// Scratch buffers reused across line solves (single-threaded use).
let scrFwd = new Uint8Array(0);
let scrBwd = new Uint8Array(0);
let scrFilled = new Int32Array(0);
let scrEmpty = new Int32Array(0);
let scrOut = new Int8Array(0);
let scrMark = new Int32Array(0);

function growScratch(L: number, k: number): void {
  if (scrFwd.length < (k + 1) * (L + 1)) scrFwd = new Uint8Array((k + 1) * (L + 1));
  if (scrBwd.length < (k + 1) * (L + 2)) scrBwd = new Uint8Array((k + 1) * (L + 2));
  if (scrFilled.length < L + 1) {
    scrFilled = new Int32Array(L + 1);
    scrEmpty = new Int32Array(L + 1);
  }
  if (scrOut.length < L) scrOut = new Int8Array(L);
  if (scrMark.length < L + 1) scrMark = new Int32Array(L + 1);
}

// Solve one line exactly: `cells` (length L) against `clue`.
// Returns an array of forced values (U where undecided), or null when no
// arrangement of the blocks is consistent with the cells already set.
function solveLine(cells: Int8Array, clue: number[]): Int8Array | null {
  const L = cells.length;
  const k = clue.length;
  growScratch(L, k);
  const fwd = scrFwd;
  const bwd = scrBwd;
  const filledBefore = scrFilled;
  const emptyBefore = scrEmpty;
  const out = scrOut;
  const fillMark = scrMark;
  // The DP loops below do not write fwd[j][0] or bwd[j][L]/bwd[j][L+1];
  // clear the scratch or stale values from a previous line leak in.
  fwd.fill(0, 0, (k + 1) * (L + 1));
  bwd.fill(0, 0, (k + 1) * (L + 2));
  fillMark.fill(0, 0, L + 1);
  // Prefix counts so "no filled / no empty in [a,b)" is O(1).
  for (let i = 0; i < L; i++) {
    filledBefore[i + 1] = filledBefore[i]! + (cells[i] === F ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i]! + (cells[i] === E ? 1 : 0);
  }
  const noFilled = (a: number, b: number): boolean => filledBefore[b]! - filledBefore[a]! === 0;
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b]! - emptyBefore[a]! === 0;

  // fwd[j][i]: the first j blocks fit inside the first i cells.
  const W1 = L + 1;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[j * W1 + i - 1] === 1 && cells[i - 1] !== F;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          ok = j === 1 ? fwd[s] === 1 : s >= 1 && cells[s - 1] !== F && fwd[(j - 1) * W1 + s - 1] === 1;
        }
      }
      fwd[j * W1 + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return null;

  // bwd[j][i]: blocks j..k-1 fit inside cells [i, L).
  const W2 = L + 2;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j]!;
    for (let i = L - 1; i >= 0; i--) {
      let ok = cells[i] !== F && bwd[j * W2 + i + 1] === 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          ok = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && cells[e] !== F && bwd[(j + 1) * W2 + e + 1] === 1;
        }
      }
      bwd[j * W2 + i] = ok ? 1 : 0;
    }
  }

  // A cell can be filled when some block can cover it: sweep every block
  // over every start it can take (left and right sides must fit) and mark
  // the covered span with a difference array — O(k*L) total.
  for (let j = 0; j < k; j++) {
    const len = clue[j]!;
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && cells[s - 1] !== F && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && cells[e] !== F && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]!++;
      fillMark[e]!--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c]!;
    if (cells[c] === F) {
      out[c] = F;
      continue;
    }
    const fillOk = run > 0;
    let emptyOk = false;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        emptyOk = true;
        break;
      }
    }
    if (fillOk && emptyOk) out[c] = U;
    else if (fillOk) out[c] = F;
    else if (emptyOk) out[c] = E;
    else return null;
  }
  return out.slice(0, L);
}

// Propagate line solving to a fixed point, starting from the dirty lines
// given (all of them by default). A line that changes marks the crossing
// lines dirty. Returns 'solved' (no unknowns left and every line
// consistent), 'stuck', or 'contra'. Gives up ('stuck') once the work
// budget is spent, so a hard puzzle cannot eat the whole run's wall.
function propagate(
  p: Puzzle,
  grid: Int8Array,
  rowDirtyIn?: Uint8Array,
  colDirtyIn?: Uint8Array,
  changed?: number[] | null,
): 'solved' | 'stuck' | 'contra' {
  const { width: W, height: H } = p;
  const rowDirty = rowDirtyIn ?? new Uint8Array(H).fill(1);
  const colDirty = colDirtyIn ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const colBuf = new Int8Array(H);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x]!;
        if (rowBuf[x] === U) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > workLimit) return 'stuck';
      const solved = solveLine(rowBuf, p.rows[y]!);
      if (solved === null) return 'contra';
      for (let x = 0; x < W; x++) {
        if (solved[x] !== rowBuf[x]) {
          grid[y * W + x] = solved[x]!;
          if (changed) changed.push(y * W + x);
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x]!;
        if (colBuf[y] === U) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > workLimit) return 'stuck';
      const solved = solveLine(colBuf, p.cols[x]!);
      if (solved === null) return 'contra';
      for (let y = 0; y < H; y++) {
        if (solved[y] !== colBuf[y]) {
          grid[y * W + x] = solved[y]!;
          if (changed) changed.push(y * W + x);
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === U) return 'stuck';
  return 'solved';
}

// Line solving on a copy with one cell set: the copy, its status, and
// the cells propagation decided (for the probe's intersect step).
// Only the changed cell's row and column start dirty.
function trial(
  p: Puzzle,
  grid: Int8Array,
  cell: number,
  value: number,
): { grid: Int8Array; status: 'solved' | 'stuck' | 'contra'; changed: number[] } {
  const g = grid.slice();
  g[cell] = value;
  const { width: W, height: H } = p;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[((cell / W) | 0)] = 1;
  dc[cell % W] = 1;
  const changed: number[] = [];
  return { grid: g, status: propagate(p, g, dr, dc, changed), changed };
}

// Probing on `grid` (changed in place): line solving, then each unknown
// cell tried filled and empty; a value that contradicts is ruled out (the
// other trial's grid is kept), the cells both trials agree on are set and
// the changed lines re-solved at once, and it goes on until a full pass
// moves nothing or the pass budget runs out.
function probe(p: Puzzle, grid: Int8Array): 'solved' | 'stuck' | 'contra' {
  for (let pass = 0; pass < PROBE_PASSES; pass++) {
    const st = propagate(p, grid);
    if (st !== 'stuck') return st;
    if (work > workLimit) return 'stuck';
    let moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== U) continue;
      const a = trial(p, grid, cell, F);
      if (a.status === 'solved') {
        grid.set(a.grid);
        return 'solved';
      }
      const b = trial(p, grid, cell, E);
      if (b.status === 'solved') {
        grid.set(b.grid);
        return 'solved';
      }
      if (a.status === 'contra' && b.status === 'contra') return 'contra';
      let changed = false;
      if (a.status === 'contra') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contra') {
        grid.set(a.grid);
        changed = true;
      } else {
        const dr = new Uint8Array(p.height);
        const dc = new Uint8Array(p.width);
        // Only cells trial A decided can be forced by agreement: a cell
        // both trials decide the same way is in A's changed list.
        for (const i of a.changed) {
          if (grid[i] === U && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i]!;
            dr[((i / p.width) | 0)] = 1;
            dc[i % p.width] = 1;
            changed = true;
          }
        }
        if (changed) {
          // Only the changed cells' lines can move; re-solve just those.
          const r = propagate(p, grid, dr, dc);
          if (r !== 'stuck') return r;
        }
      }
      if (changed) moved = true;
      if (work > workLimit) return 'stuck';
    }
    if (!moved) return 'stuck';
  }
  return 'stuck';
}

// The unknown cell to branch on: the first unknown cell of the line with
// the fewest unknown cells.
function branchCell(p: Puzzle, grid: Int8Array): number {
  const { width: W, height: H } = p;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === U) {
      n++;
      if (first < 0) first = y * W + x;
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === U) {
      n++;
      if (first < 0) first = y * W + x;
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

// Depth-first search. `grid` is mutated to the solution on success.
function search(p: Puzzle, grid: Int8Array, nodes: { n: number }): boolean {
  const status = probe(p, grid);
  if (status === 'solved') return true;
  if (status === 'contra') return false;
  if (work > workLimit) return false;
  if (++nodes.n > NODE_LIMIT) return false;
  const cell = branchCell(p, grid);
  if (cell < 0) return false;
  for (const v of [F, E]) {
    const g = grid.slice();
    g[cell] = v;
    if (search(p, g, nodes)) {
      grid.set(g);
      return true;
    }
    if (nodes.n > NODE_LIMIT || work > workLimit) return false;
  }
  return false;
}

function solvePuzzle(p: Puzzle): { grid: Int8Array; solved: boolean; nodes: number; work: number } {
  work = 0;
  workLimit = Math.max(p.width, p.height) >= 60 ? WORK_LIMIT_LARGE : WORK_LIMIT_SMALL;
  const grid = new Int8Array(p.width * p.height);
  const nodes = { n: 0 };
  const solved = search(p, grid, nodes);
  return { grid, solved, nodes: nodes.n, work };
}

function main(): void {
  for (const id of readdirSync(INPUT).sort()) {
    const p = parsePuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
    const { grid, solved, nodes, work: w } = solvePuzzle(p);
    const lines: string[] = [];
    for (let y = 0; y < p.height; y++) {
      let row = '';
      for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === F ? '#' : '.';
      lines.push(row);
    }
    mkdirSync(join(OUTPUT, id), { recursive: true });
    writeFileSync(join(OUTPUT, id, 'solution.txt'), lines.join('\n') + '\n');
    if (!solved) process.stderr.write(id + ': NOT SOLVED (nodes=' + nodes + ' work=' + w + ')\n');
    else process.stderr.write(id + ': solved (nodes=' + nodes + ' work=' + w + ')\n');
  }
}

main();
