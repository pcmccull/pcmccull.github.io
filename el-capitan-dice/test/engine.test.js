const E = require('../engine.js'), a = require('assert');
const bots = n => [...Array(n)].map((_, i) => ({ id: 'b' + i })), table = (n, seed) => ({ order: bots(n).map(b => b.id), bots: bots(n), seed });
const long = E.trailsFor({ order: Array(5) }), short = E.trailsFor({ order: Array(6) });
const run = (a, b) => Array.from({ length: Math.abs(a - b) + 1 }, (_, i) => a + i * Math.sign(b - a));

// trails: 2 to 12 for up to five players, 2 to 10 for more, the bottom two reversed
a.deepEqual(long, [run(2, 12), run(2, 12), run(12, 2), run(12, 2)]);
a.deepEqual(short, [run(2, 10), run(2, 10), run(10, 2), run(10, 2)]);
a.deepEqual(long.map(E.need), [5, 5, 5, 5]); a.deepEqual(short.map(E.need), [3, 3, 3, 3]);
// games started on the hill trails keep them
const hills = E.trailsFor({ order: Array(3), seed: E.HILLS + 'x' });
a.deepEqual(hills[0], [5, 6, 7, 8, 9, 10, 9, 8, 7, 6]); a.equal(E.need(hills[0]), 6);
a.equal(E.need(E.trailsFor({ order: Array(8), seed: E.HILLS + 'x' })[0]), 5);

// marks
const at = l => l.map(m => [m.k, m.i]), none = [[], [], [], []], up = [false, false, false, false];
a.deepEqual(at(E.moves(long, up, none, [3, 3, 1, 1, 1, 1], false)), [[0, 4], [1, 4], [2, 6], [3, 6]]);
a.deepEqual(at(E.moves(long, up, none, [3, 4, 2, 6, 1, 1], true)), [[0, 3], [0, 4], [1, 7], [1, 8], [2, 7], [2, 8], [3, 7], [3, 8]]); // each trail with its own die
a.deepEqual(at(E.moves(long, up, [[4], [3], [8], []], [3, 3, 1, 1, 1, 1], false)), [[1, 4], [3, 6]]); // never back
const closing = (trails, marks) => E.moves(trails, up, [marks, [], [], []], trails === long ? [6, 6, 1, 1, 1, 1] : [5, 5, 1, 1, 1, 1], false).some(m => m.k === 0);
a(!closing(long, [0, 1, 2, 3])); a(closing(long, [0, 1, 2, 3, 4])); a(!closing(short, [0, 1])); a(closing(short, [0, 1, 2]));
a.deepEqual(E.play(long, up, none, [3, 3, 1, 1, 1, 1], { c: [0, 0], e: 'junk' }), none); // anything illegal is a skip
a.deepEqual(E.play(long, up, none, [3, 3, 1, 1, 1, 1], { c: [2, 6], e: [3, 8] }), [[], [], [6], [8]]);

// winning
a(!E.moves(long, [true, false, false, false], none, [3, 3, 1, 1, 1, 1], false).some(m => m.k === 0)); // closed for everyone
a.equal(E.score(long, [[0, 1], [2], [], []]), 3); a.equal(E.score(long, [[0, 10], [10], [8], []]), 8); a.equal(E.closes(long, [[10], [10], [8], []]), 2);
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
