// Faster drop-in for makefun-diff 1.0.0 (same patch format and same Myers
// tie-breaks as the reference; see the bounty brief).
//
// v2: the front half is v1 unchanged (lines interned to integer ids via one
// shared Map; common prefix/suffix trimmed on ids; the patch assembled from
// the reference's own run grouping). The Myers search is rewritten:
//
//  - One record per (d, diagonal): reached[d] is a packed Int32Array whose
//    slot idx holds the furthest oldPos on diagonal k = 2*idx - d. That
//    record doubles as the frontier the next level reads (its two
//    predecessors are slots idx-1 and idx of reached[d-1]), so a step
//    costs two reads and one write, with no separate frontier arrays and
//    no winning-move array: the move that won is recomputed during
//    backtracking from the same two predecessor reaches the forward rule
//    compared.
//  - The two edge diagonals (k = -d and k = d, where only one move can
//    exist) are handled outside the main loop, so the interior loop drops
//    its per-step boundary branches.
//  - Backtracking emits coalesced runs directly (a snake contributes one
//    run of its full length) instead of one ops entry per line.
//
// Output bytes are identical to v1 (and to the reference) on every input;
// only the search's bookkeeping changed.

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
  const NONE = -2147483648;
  // reached[d][idx] = furthest oldPos on diagonal k = 2*idx - d at level d.
  // Each level's array is also the frontier the next level reads, so a step
  // costs one record write and no separate frontier is kept.
  const reached = [];

  {
    let oldPos = -1, newPos = -1;
    while (oldPos + 1 < n && newPos + 1 < m && a[oldPos + 1] === b[newPos + 1]) { oldPos++; newPos++; }
    reached.push(Int32Array.of(oldPos));
    if (oldPos + 1 >= n && newPos + 1 >= m) return n > 0 ? [{ kind: KEEP, count: n }] : [];
  }

  let D = -1;
  for (let d = 1; d <= maxEdit; d++) {
    const prc = reached[d - 1];
    const rc = new Int32Array(d + 1);
    reached.push(rc);
    // Left edge (k = -d): only an insertion from diagonal -d+1 is possible.
    {
      const add = prc[0];
      if (add !== NONE && add + d < m) {
        let oldPos = add;
        let newPos = oldPos + d;
        while (oldPos + 1 < n && newPos + 1 < m && a[oldPos + 1] === b[newPos + 1]) { oldPos++; newPos++; }
        rc[0] = oldPos;
        if (oldPos + 1 >= n && newPos + 1 >= m) { D = d; break; }
      } else rc[0] = NONE;
    }
    for (let idx = 1, k = 2 - d; idx < d; idx++, k += 2) {
      const rem = prc[idx - 1];
      const add = prc[idx];
      const canRemove = rem !== NONE && rem + 1 < n;
      const canAdd = add !== NONE && add - k < m;
      if (!canRemove && !canAdd) { rc[idx] = NONE; continue; }
      const byDeletion = canRemove ? rem + 1 : -2;
      const byInsertion = canAdd ? add : -2;
      let oldPos;
      if (byDeletion >= byInsertion) oldPos = rem + 1;
      else oldPos = add;
      let newPos = oldPos - k;
      while (oldPos + 1 < n && newPos + 1 < m && a[oldPos + 1] === b[newPos + 1]) { oldPos++; newPos++; }
      rc[idx] = oldPos;
      if (oldPos + 1 >= n && newPos + 1 >= m) { D = d; break; }
    }
    if (D !== -1) break;
    // Right edge (k = d): only a deletion from diagonal d-1 is possible.
    {
      const rem = prc[d - 1];
      if (rem !== NONE && rem + 1 < n) {
        let oldPos = rem + 1;
        let newPos = oldPos - d;
        while (oldPos + 1 < n && newPos + 1 < m && a[oldPos + 1] === b[newPos + 1]) { oldPos++; newPos++; }
        rc[d] = oldPos;
        if (oldPos + 1 >= n && newPos + 1 >= m) { D = d; }
      } else rc[d] = NONE;
    }
  }
  if (D === -1) throw new Error('makefun-diff: the search ended without reaching both ends');

  const rev = [];
  const emit = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let x = n, y = m;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const idx = (k + d) / 2;
    const prc = reached[d - 1];
    const rem = idx > 0 ? prc[idx - 1] : NONE;
    const add = idx < d ? prc[idx] : NONE;
    const canRemove = rem !== NONE && rem + 1 < n;
    const canAdd = add !== NONE && add - k < m;
    const byDeletion = canRemove ? rem + 1 : -2;
    const byInsertion = canAdd ? add : -2;
    const del = byDeletion >= byInsertion;
    const pOld = del ? rem : add;
    const px = pOld + 1, py = px - (del ? k - 1 : k + 1);
    const ix = del ? px + 1 : px, iy = del ? py : py + 1;
    emit(KEEP, x - ix);
    emit(del ? DELETE : INSERT, 1);
    x = px; y = py;
  }
  emit(KEEP, x);
  rev.reverse();
  return rev;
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
