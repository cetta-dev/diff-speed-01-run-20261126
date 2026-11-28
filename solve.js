// Faster drop-in for makefun-diff 1.0.0 (same patch format and same Myers
// tie-breaks as the reference; see the bounty brief).
//
// What is different from the reference implementation:
//  - Lines are interned to small integers once (one Map shared by both texts),
//    so every comparison in the search and in prefix/suffix trimming is an
//    integer compare, not a string compare.
//  - The Myers frontier is two Int32Arrays (oldPos per diagonal), not a linked
//    list of path objects allocated for every diagonal of every d.
//  - For each (d, diagonal) only two small facts are kept in triangular typed
//    arrays: which move won (one byte) and the oldPos it reached (one int32).
//    The edit script is rebuilt by walking those backwards, instead of
//    carrying a component history on every candidate path.
//  - The patch text is assembled from the same runs the reference produces:
//    common prefix/suffix kept, deletions before insertions in each change
//    run, hunks with 3 lines of context, runs <= 6 kept lines apart merged,
//    "%" after a final line that has no newline.

const KEEP = 0, DELETE = 1, INSERT = 2;
const CONTEXT = 3;

/** Split a text into lines (each keeps its "\n"; a trailing partial line stays bare) and intern them. */
function tokenize(text, intern, linesOut, idsOut) {
  let pos = 0;
  const len = text.length;
  while (pos < len) {
    let nl = text.indexOf('\n', pos);
    if (nl === -1) nl = len - 1;
    const line = text.slice(pos, nl + 1);
    let id = intern.get(line);
    if (id === undefined) { id = intern.size; intern.set(line, id); }
    linesOut.push(line);
    idsOut.push(id);
    pos = nl + 1;
  }
}

/**
 * Myers greedy search over the id arrays a / b, exactly the reference's rule:
 * furthest oldPos wins, a tie goes to the deletion, no candidate may move
 * past either end, no edge diagonal is pruned, and every diagonal is
 * followed along its snake. Returns the runs [{kind,count}] of the segment.
 */
function editRuns(a, b) {
  const n = a.length, m = b.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) return [{ kind: INSERT, count: m }];
  if (m === 0) return [{ kind: DELETE, count: n }];

  const maxEdit = n + m;
  const width = 2 * maxEdit + 3;
  const off = maxEdit + 1;
  const NONE = -2147483648;
  let prev = new Int32Array(width).fill(NONE);
  let cur = new Int32Array(width).fill(NONE);
  // Per d: choice[d][k + d] is 1 when the deletion won on diagonal k, and
  // reached[d][k + d] is the oldPos that diagonal's path ended at.
  const choice = [];
  const reached = [];

  // d = 0: the starting path and its snake.
  {
    let oldPos = -1, newPos = -1;
    while (oldPos + 1 < n && newPos + 1 < m && a[oldPos + 1] === b[newPos + 1]) { oldPos++; newPos++; }
    prev[off] = oldPos;
    choice.push(new Int8Array(1));
    reached.push(Int32Array.of(oldPos));
    if (oldPos + 1 >= n && newPos + 1 >= m) return n > 0 ? [{ kind: KEEP, count: n }] : [];
  }

  let D = -1;
  for (let d = 1; d <= maxEdit; d++) {
    const ch = new Int8Array(2 * d + 1);
    const rc = new Int32Array(2 * d + 1);
    choice.push(ch);
    reached.push(rc);
    for (let k = -d; k <= d; k += 2) {
      const rem = prev[off + k - 1];
      const add = prev[off + k + 1];
      const canRemove = rem !== NONE && rem + 1 < n;
      const canAdd = add !== NONE && add - k < m;
      if (!canRemove && !canAdd) { rc[k + d] = NONE; cur[off + k] = NONE; continue; }
      const byDeletion = canRemove ? rem + 1 : -2;
      const byInsertion = canAdd ? add : -2;
      let oldPos;
      if (byDeletion >= byInsertion) { oldPos = rem + 1; ch[k + d] = 1; }
      else { oldPos = add; ch[k + d] = 0; }
      // Snake: follow every line equal in both.
      let newPos = oldPos - k;
      while (oldPos + 1 < n && newPos + 1 < m && a[oldPos + 1] === b[newPos + 1]) { oldPos++; newPos++; }
      cur[off + k] = oldPos;
      rc[k + d] = oldPos;
      if (oldPos + 1 >= n && newPos + 1 >= m) { D = d; break; }
    }
    if (D !== -1) break;
    const t = prev; prev = cur; cur = t;
  }
  if (D === -1) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the recorded moves backwards from (n, m), coalescing into runs.
  const ops = [];
  let x = n, y = m;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const del = choice[d][k + d] === 1;
    const pk = del ? k - 1 : k + 1;
    const pOld = reached[d - 1][pk + (d - 1)]; // oldPos of the path extended
    const px = pOld + 1, py = px - pk;         // that path's end, consumed counts
    const ix = del ? px + 1 : px, iy = del ? py : py + 1; // just after the move
    while (x > ix && y > iy) { ops.push(KEEP); x--; y--; }
    ops.push(del ? DELETE : INSERT);
    x = px; y = py;
  }
  while (x > 0 && y > 0) { ops.push(KEEP); x--; y--; }
  const runs = [];
  for (let i = ops.length - 1; i >= 0; i--) {
    const kind = ops[i];
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) last.count++;
    else runs.push({ kind, count: 1 });
  }
  return runs;
}

function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const aStr = [], bStr = [], aId = [], bId = [];
  tokenize(input.old, intern, aStr, aId);
  tokenize(input.new, intern, bStr, bId);
  const a = Int32Array.from(aId), b = Int32Array.from(bId);
  const n = a.length, m = b.length;

  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  if (n - prefix - suffix > 0 || m - prefix - suffix > 0) {
    const seg = editRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix));
    for (const r of seg) runs.push(r);
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });
  // Merge adjacent keeps (the segment may itself start/end with a snake).
  const merged = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && last.kind === r.kind) last.count += r.count;
    else merged.push({ kind: r.kind, count: r.count });
  }

  // Change runs, exactly as the reference groups them.
  const changes = [];
  let o = 0, p = 0, deleted = 0, inserted = 0;
  for (const r of merged) {
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prevC = h ? h[h.length - 1] : undefined;
    if (prevC !== undefined && c.o - (prevC.o + prevC.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0], last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aStr[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aStr[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bStr[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aStr[at]));
  }
  return out.join('');
}
