const E = require('../engine.js'), a = require('assert');
const bots = n => [...Array(n)].map((_, i) => ({ id: 'b' + i })), table = (n, seed) => ({ order: bots(n).map(b => b.id), bots: bots(n), seed });
const long = E.trailsFor({ order: Array(5) }), short = E.trailsFor({ order: Array(6) });
const run = (a, b) => Array.from({ length: Math.abs(a - b) + 1 }, (_, i) => a + i * Math.sign(b - a));

// trails: 2 to 12 for up to five players, 2 to 10 for more, the bottom two reversed
a.deepEqual(long, [run(2, 12), run(2, 12), run(12, 2), run(12, 2)]);
a.deepEqual(short, [run(2, 10), run(2, 10), run(10, 2), run(10, 2)]);
const rules = E.replay(table(6, E.SEED), {}), needs = (st, trails) => trails.map(l => E.need(st, l));
a.deepEqual(needs(rules, long), [4, 4, 4, 4]); a.deepEqual(needs({ short: 4 }, long), [5, 5, 5, 5]); a.deepEqual(needs({ short: 4 }, short), [4, 4, 4, 4]); a.deepEqual(needs(rules, short), [4, 4, 4, 4]); a.deepEqual(needs({}, short), [3, 3, 3, 3]); // 3 at tables from before
a.equal(E.penalty(rules), 20); a.equal(E.penalty({}), 2);
// games started on the hill trails keep them
const hills = E.trailsFor({ order: Array(3), seed: 'hills-' + 'x' });
a.deepEqual(hills[0], [5, 6, 7, 8, 9, 10, 9, 8, 7, 6]); a.equal(E.need({}, hills[0]), 6);
a.equal(E.need({}, E.trailsFor({ order: Array(8), seed: 'hills-' + 'x' })[0]), 5);

// dice: 1 to 5 where the numbers stop at 10, 1 to 6 where they go to 12 and at tables from before
const facesOf = (n, seed) => E.replay({ order: bots(n).map(b => b.id), bots: [], seed }, {}).faces, rolled = n => new Set(Array.from({ length: 400 }, () => E.rollDice(Math.random, n)).flat());
a.deepEqual([2, 5, 6, 10].map(n => facesOf(n, E.SEED)), [6, 6, 5, 5]); a.equal(facesOf(8, 'brisk-x'), 6);
a.deepEqual([...rolled(5)].sort(), [1, 2, 3, 4, 5]); a.deepEqual([...rolled(6)].sort(), [1, 2, 3, 4, 5, 6]);
{ const g = { order: bots(6).map(b => b.id), bots: [], seed: E.SEED }; a.deepEqual(E.replay(g, { b0: { rolls: { 0: [6, 1, 1, 1, 1, 1] }, log: {} } }).waiting, ['b0']); } // a six is not a roll here

// marks
const at = l => l.map(m => [m.k, m.i]), none = [[], [], [], []], on = (trails, more) => ({ trails, closed: [false, false, false, false], ...more });
a.deepEqual(at(E.moves(on(long), none, [3, 3, 1, 1, 1, 1], false)), [[0, 4], [1, 4], [2, 6], [3, 6]]);
a.deepEqual(at(E.moves(on(long), none, [3, 4, 2, 6, 1, 1], true)), [[0, 3], [0, 4], [1, 7], [1, 8], [2, 7], [2, 8], [3, 7], [3, 8]]); // each trail with its own die
a.deepEqual(at(E.moves(on(long), [[4], [3], [8], []], [3, 3, 1, 1, 1, 1], false)), [[1, 4], [3, 6]]); // never back
const closing = (trails, marks) => E.moves(on(trails, { need: 4 }), [marks, [], [], []], trails === long ? [6, 6, 1, 1, 1, 1] : [5, 5, 1, 1, 1, 1], false).some(m => m.k === 0);
a(!closing(long, [0, 1, 2])); a(closing(long, [0, 1, 2, 3])); a(!closing(short, [0, 1, 2])); a(closing(short, [0, 1, 2, 3]));
a.deepEqual(E.play(on(long), none, [3, 3, 1, 1, 1, 1], { c: [0, 0], e: 'junk' }), none); // anything illegal is a skip
a.deepEqual(E.play(on(long), none, [3, 3, 1, 1, 1, 1], { c: [2, 6], e: [3, 8] }), [[], [], [6], [8]]);

// scoring
const now = { trails: long, stack: true }, old = { trails: long };
a.equal(E.score(now, none), 0); a.equal(E.score(now, [[0, 4, 5], [], [], []]), 6); a.equal(E.score(now, [[0, 1], [2], [], []]), 4); // 1+2+3, then 1+2 and 1
a.equal(E.score(now, [[0, 1, 2, 3, 4, 10], [], [], []]), 30); a.equal(E.score(now, [[0], [], [], []], 2), -3); // five marks and 15; one mark and two penalties
const times = { ...now, times: true };
a.equal(E.score(times, [[0, 4, 5], [], [], []]), 18); a.equal(E.score(times, [[0, 1, 2, 3], [1, 2], [3], []]), 47); // 10x4, 3x2 and 1x1
a.equal(E.score(times, [[0, 1, 2, 3, 4, 10], [], [], []], 1), 88); // 15x5, 15 for closing, less a penalty
a.equal(E.score(old, [[0, 1], [2], [], []]), 3); a.equal(E.score(old, [[0, 10], [10], [8], []]), 8); a.equal(E.closes(long, [[10], [10], [8], []]), 2);
a(E.rank(now, [[0, 1, 2], [], [], []]) > E.rank(now, [[0, 2, 4], [], [], []])); // same points, longer run

// shared dice: the first in order rolls, then everyone marks
const bare = () => ({ rolls: {}, log: {} }), g = { order: ['x', 'y'], bots: [], seed: E.SEED + 'x' }, s = { x: bare(), y: bare() };
s.y.rolls[0] = [1, 1, 1, 1, 1, 1]; let r = E.replay(g, s); // not y's turn to roll
a.equal(r.roller, 'x'); a.deepEqual(r.waiting, ['x']); a.equal(r.rolls.y, null);
s.x.rolls[0] = 'junk'; a.deepEqual(E.replay(g, s).waiting, ['x']);
s.x.rolls[0] = [3, 3, 1, 1, 1, 1]; r = E.replay(g, s); a.deepEqual(r.waiting, ['x', 'y']); a.deepEqual(r.rolls.y, [3, 3, 1, 1, 1, 1]);
s.x.log[0] = { c: [0, 4], e: [2, 8] }; s.y.log[0] = { c: [0, 4], e: [2, 8] }; r = E.replay(g, s); // both ask for a colored mark
a.deepEqual(r.P.x, [[4], [], [8], []]); a.deepEqual(r.P.y, [[4], [], [], []]); a.equal(r.roller, 'y'); a.deepEqual(r.missed, { x: 0, y: 0 });
s.y.rolls[1] = [1, 1, 1, 1, 1, 1]; s.x.log[1] = s.y.log[1] = { c: [], e: [] }; r = E.replay(g, s);
a.deepEqual(r.missed, { x: 0, y: 1 }); a.equal(E.score(r, r.P.y, r.missed.y), -19); a.equal(r.roller, 'x'); // only the roller pays

// the penalty limit: the fourth ends the game with up to five players, the third with more
const idle = (n, seed, rounds) => { const order = [...Array(n)].map((_, i) => 'p' + i), seats = Object.fromEntries(order.map(id => [id, bare()])); for (let t = 0; t < rounds; t++) { seats[order[t % n]].rolls[t] = [1, 1, 1, 1, 1, 1]; for (const id of order) seats[id].log[t] = { c: [], e: [] }; } return E.replay({ order, bots: [], seed }, seats); };
a(!idle(2, E.SEED, 6).over); r = idle(2, E.SEED, 9); a(r.over); a.equal(r.t, 7); a.deepEqual(r.missed, { p0: 4, p1: 3 }); // the table's total doesn't count
a.equal(idle(5, E.SEED, 40).t, 16); a.equal(idle(6, E.SEED, 40).t, 13); a(!idle(2, 'roller-', 40).over); // no limit at tables from before it

// older tables: own dice, two marks each, no penalty
const og = { ...g, seed: 'slopes-' + 'x' }, os = { x: bare(), y: bare() };
os.x.rolls[0] = os.y.rolls[0] = [3, 3, 1, 1, 1, 1]; os.x.log[0] = { c: [0, 4], e: [2, 8] }; a.deepEqual(E.replay(og, os).waiting, ['y']);
os.y.log[0] = { c: [], e: [] }; r = E.replay(og, os); a.equal(r.t, 1); a.equal(r.roller, null); a.deepEqual(r.missed, { x: 0, y: 0 }); a.deepEqual(r.P.x, [[4], [], [8], []]);

const ranksOf = r => Object.entries(r.P).map(([id, p]) => E.rank(r, p, r.missed[id]));
for (const n of [2, 3, 5, 6, 8, 10]) {
  let turns = 0, short = 0, fines = 0, points = 0, most = 0, ties = 0; const N = 300;
  for (let i = 0; i < N; i++) {
    const r = E.replay(table(n, E.SEED + i), {}), ranks = ranksOf(r), top = Math.max(...ranks);
    a(r.over);  turns += r.t; points += Math.max(...Object.entries(r.P).map(([id, p]) => E.score(r, p, r.missed[id]))); short += r.closed.filter(Boolean).length < 2; fines += Object.values(r.missed).reduce((x, y) => x + y) / n; most = Math.max(most, r.t); ties += ranks.filter(x => x === top).length > 1;
  }
  console.log(n, 'players: rounds', (turns / N).toFixed(1), 'most', most, 'shared wins', (ties / N).toFixed(2), 'ended by penalties', (short / N).toFixed(2), 'winning score', (points / N).toFixed(0), 'penalties each', (fines / N).toFixed(1));
}
console.log('ok');
