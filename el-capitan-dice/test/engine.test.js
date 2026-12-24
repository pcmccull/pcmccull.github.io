const E = require('../engine.js'), a = require('assert');
const bots = n => [...Array(n)].map((_, i) => ({ id: 'b' + i })), table = (n, seed) => ({ order: bots(n).map(b => b.id), bots: bots(n), seed });
const long = E.trailsFor({ order: Array(3) }), short = E.trailsFor({ order: Array(8) });

// trails: neighbors differ by one, and each turns exactly once
for (const [set, size] of [[long, 10], [short, 7]]) for (const l of set) {
  a.equal(l.length, size);
  const steps = l.slice(1).map((n, i) => n - l[i]);
  a(steps.every(d => Math.abs(d) === 1)); a.equal(steps.slice(1).filter((d, i) => d !== steps[i]).length, 1);
}
a.equal(E.trailsFor({ order: Array(5) }), long); a.equal(E.trailsFor({ order: Array(6) }), short);

// marks
const at = l => l.map(m => [m.k, m.i]), none = [[], [], [], []], up = [false, false, false, false];
a.deepEqual(at(E.moves(long, up, none, [3, 3, 1, 1, 1, 1], false)), [[0, 1], [1, 3], [1, 7], [2, 0], [3, 2], [3, 8]]); // the closing 6 on Plum is locked
a.deepEqual(at(E.moves(long, up, none, [3, 4, 2, 6, 1, 1], true)), [[0, 0], [0, 1], [1, 0], [3, 3], [3, 4], [3, 6], [3, 7]]); // each trail with its own die
a.deepEqual(at(E.moves(long, up, [[1], [3], [], []], [3, 3, 1, 1, 1, 1], false)), [[1, 7], [2, 0], [3, 2], [3, 8]]); // never back
a(E.moves(long, up, [[0, 1, 2, 3, 4, 5], [], [], []], [3, 3, 1, 1, 1, 1], false).some(m => m.k === 0 && m.i === 9)); // six marks open the closing number
a.deepEqual(E.play(long, up, none, [3, 3, 1, 1, 1, 1], { c: [0, 0], e: 'junk' }), none); // anything illegal is a skip
a.deepEqual(E.play(long, up, none, [3, 3, 1, 1, 1, 1], { c: [2, 0], e: [3, 4] }), [[], [], [0], [4]]);

// winning
a(!E.moves(long, [true, false, false, false], none, [3, 3, 1, 1, 1, 1], false).some(m => m.k === 0)); // closed for everyone
a.equal(E.score(long, [[0, 1], [2], [], []]), 3); a.equal(E.score(long, [[0, 9], [9], [8], []]), 8); a.equal(E.closes(long, [[9], [9], [8], []]), 2);
a(E.rank(long, [[0, 1, 2], [], [], []]) > E.rank(long, [[0, 2, 4], [], [], []])); // same marks, longer run

// people: a round waits for every roll and entry, bad data counts as missing
const g = { order: ['h', 'b0'], bots: bots(1), seed: E.SEED + 'x' }, s = { h: { rolls: {}, log: {} } };
a.deepEqual(E.replay(g, s).waiting, ['h']); s.h.log[0] = { c: [], e: [] }; a.equal(E.replay(g, s).t, 0);
s.h.rolls[0] = [1, 2, 3, 4, 5, 6]; a.equal(E.replay(g, s).t, 1); s.h.rolls[1] = 'x'; a.equal(E.replay(g, s).rolls.h, null);
a.deepEqual(E.replay(g, s), E.replay(g, s));

for (const n of [2, 5, 6, 8, 10]) {
  let turns = 0, most = 0, ties = 0; const N = 300;
  for (let i = 0; i < N; i++) {
    const r = E.replay(table(n, E.SEED + i), {}), ranks = Object.values(r.P).map(p => E.rank(r.trails, p)), top = Math.max(...ranks);
    a(r.over); a(r.closed.filter(Boolean).length >= 2); turns += r.t; most = Math.max(most, r.t); ties += ranks.filter(x => x === top).length > 1;
  }
  console.log(n, 'players: rounds', (turns / N).toFixed(1), 'most', most, 'shared wins', ties / N);
}
console.log('ok');
