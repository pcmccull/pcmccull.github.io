// El Capitan Dice rules engine. Pure functions: the whole game is replayed from
// each player's own record of rolls and marks, so no two devices write the same data.
(function (root) {
  // A table's seed starts with the name of its rules, so a game already under way keeps its own.
  // shared: one player rolls for the table. limit: penalties can end the game. stack: each mark in a column is worth more
  // than the last. times: a column's points are multiplied by its marks. need: marks that open a column's last number (short: only at big tables).
  // fives: big tables, whose columns stop at 10, roll dice numbered 1 to 5. penalty: points a roller loses for marking nothing. hills: the older up-and-back trails.
  const RULES = {
    'fives-': { shared: true, limit: true, stack: true, times: true, need: 4, penalty: 20, fives: true },
    'brisk-': { shared: true, limit: true, stack: true, times: true, need: 4, penalty: 20 },
    'steady-': { shared: true, limit: true, stack: true, times: true, short: 4, penalty: 20 },
    'times-': { shared: true, limit: true, stack: true, times: true },
    'stack-': { shared: true, limit: true, stack: true },
    'limit-': { shared: true, limit: true },
    'roller-': { shared: true },
    'slopes-': {},
    'hills-': { hills: true },
  };
  const SEED = 'fives-';
  const rulesFor = seed => RULES[/^[a-z]+-/.exec(seed)?.[0]];
  const known = seed => !!rulesFor(seed);
  const COLORS = ['Plum', 'Green', 'Clay', 'Blue'];
  // Two trails count up and two count down. Bigger tables get shorter trails.
  const count = (...stops) => { const l = [stops[0]]; for (const to of stops) while (l.at(-1) !== to) l.push(l.at(-1) + Math.sign(to - l.at(-1))); return l; };
  const LONG = [count(2, 12), count(2, 12), count(12, 2), count(12, 2)];
  const SHORT = [count(2, 10), count(2, 10), count(10, 2), count(10, 2)];
  // The trails before these: each counted one way, then turned back.
  const HILLS_LONG = [count(5, 10, 6), count(9, 4, 8), count(6, 11, 7), count(8, 3, 7)];
  const HILLS_SHORT = [count(5, 9, 7), count(9, 5, 7), count(6, 10, 8), count(8, 4, 6)];
  // Marks needed before a trail's last number opens, by the length of the trail.
  const NEED = { 11: 5, 9: 3, 10: 6, 7: 5 };
  const BIG_TABLE = 6, ENDS = 2; // two closed trails end the game
  const CLOSING = 15, OLD_CLOSING = 3, OLD_PENALTY = 2; // points for a closing number, and lost by a roller who marks nothing
  const trailsFor = game => {
    const big = game.order.length >= BIG_TABLE;
    return rulesFor(game.seed)?.hills ? big ? HILLS_SHORT : HILLS_LONG : big ? SHORT : LONG;
  };

  // Repeatable random numbers for bots, so every device sees the same bot rolls.
  function rng(seed, t) {
    let h = 2166136261;
    for (const c of seed + ':' + t) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return () => {
      h = (h + 0x6D2B79F5) | 0;
      let x = Math.imul(h ^ (h >>> 15), 1 | h);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Two white dice, then one die for each trail.
  const rollDice = (r = Math.random, faces = 6) => Array.from({ length: 6 }, () => 1 + Math.floor(r() * faces));
  const facesFor = game => rulesFor(game.seed)?.fives && game.order.length >= BIG_TABLE ? 5 : 6;
  const okRoll = (r, faces) => Array.isArray(r) && r.length === 6 && r.every(x => Number.isInteger(x) && x >= 1 && x <= faces);

  // A player is one list of marked positions per trail.
  const newPlayer = () => [[], [], [], []];
  const last = marks => marks.at(-1) ?? -1;
  // The last number on a trail closes it for everyone. It takes a few marks on the trail first.
  const need = (st, trail) => st.need || trail.length === SHORT[0].length && st.short || NEED[trail.length];
  const penalty = st => st.penalty ?? OLD_PENALTY;
  const open = (st, trail, marks) => marks.length >= need(st, trail);
  const shut = (trail, marks) => last(marks) === trail.length - 1;
  // Can this player still close the trail? Skipping too much loses the chance for good.
  const hope = (st, trail, marks) => marks.length + trail.length - 2 - last(marks) >= need(st, trail);

  // Below, `st` is the state of a round as replay returns it: the trails, which are closed, and the rules in use.
  // Marks in a column, leaving out its closing number.
  const filled = (st, marks, k) => marks.length - (shut(st.trails[k], marks) ? 1 : 0);

  // Mark 1 uses both white dice, on any trail. Mark 2 uses one white die plus a trail's own die.
  const moves = (st, p, r, second) => st.trails.flatMap((trail, k) => {
    if (st.closed[k]) return [];
    const ok = second ? [r[0] + r[2 + k], r[1] + r[2 + k]] : [r[0] + r[1]];
    return trail.flatMap((n, i) => ok.includes(n) && i > last(p[k]) && (i < trail.length - 1 || open(st, trail, p[k])) ? [{ k, i }] : []);
  });
  const mark = (p, m) => p.map((marks, k) => k === m.k ? [...marks, m.i] : marks);
  // An entry is {c:[trail,position]|[], e:[trail,position]|[]}; anything illegal counts as a skip.
  function play(st, p, r, entry, both = true) {
    for (const [s, second] of [[entry?.c, false], [both && entry?.e, true]]) {
      const m = Array.isArray(s) && s.length === 2 && moves(st, p, r, second).find(x => x.k === s[0] && x.i === s[1]);
      if (m) p = mark(p, m);
    }
    return p;
  }
  // What a move costs a bot: mostly the numbers it skips, less what makes it attractive.
  function cost(st, p, m) {
    const n = p[m.k].length, gap = m.i - last(p[m.k]) - 1, end = m.i === st.trails[m.k].length - 1;
    return gap - (end ? st.stack ? 10 : OLD_CLOSING - 1 : 0) - (st.stack ? n * 0.25 : 0);
  }
  // Bots take the cheapest move, and pass when it costs too much. Facing a penalty, they accept more.
  function playBot(st, p, r, random, both = true) {
    const before = p, risk = !st.shared ? 0 : st.penalty ? 5 : 2; // in skipped numbers
    for (const second of both ? [false, true] : [false]) {
      const best = moves(st, p, r, second).map(m => ({ m, cost: cost(st, p, m) + random() * 0.9 })).sort((a, b) => a.cost - b.cost)[0];
      if (best && best.cost < (second ? 1.7 + (p === before ? risk : 0) : 2.5)) p = mark(p, best.m);
    }
    return p;
  }

  const closes = (trails, p) => p.filter((marks, k) => shut(trails[k], marks)).length;
  // A column's points, before its closing number. Stacked: the first mark is worth 1, the second 2, the third 3, and
  // so on, added up. Times: that sum is then multiplied by the number of marks. Before stacking, every mark was worth 1.
  const column = (st, marks, k) => { const n = filled(st, marks, k); return (st.stack ? n * (n + 1) / 2 : n) * (st.times ? n : 1); };
  const score = (st, p, missed = 0) => p.reduce((sum, marks, k) => sum + column(st, marks, k), 0) + closes(st.trails, p) * (st.stack ? CLOSING : OLD_CLOSING) - missed * penalty(st);
  // The longest stretch marked without skipping a number.
  const streak = p => Math.max(...p.map(marks => { let best = 0, run = 0; marks.forEach((i, n) => { run = n && marks[n - 1] === i - 1 ? run + 1 : 1; best = Math.max(best, run); }); return best; }));
  // Most points wins. Ties go to more trails closed, then the longest stretch.
  const rank = (st, p, missed) => score(st, p, missed) * 1000 + closes(st.trails, p) * 100 + streak(p);

  const isBot = (game, id) => (game.bots || []).some(b => b.id === id);
  // One player rolls for the table, and the turn passes around in order. Everyone may use the white dice;
  // only the roller may then use a colored one. A round ends when every player's entry is in.
  function replay(game, seats) {
    const trails = trailsFor(game), order = game.order, rules = rulesFor(game.seed) || {}, { shared } = rules, faces = facesFor(game);
    const limit = !rules.limit ? 0 : order.length >= BIG_TABLE ? 3 : 4; // one player with this many penalties ends the game; 0 means no limit
    let P = Object.fromEntries(order.map(id => [id, newPlayer()])), closed = trails.map(() => false), news = [];
    const missed = Object.fromEntries(order.map(id => [id, 0])); // times each player rolled and marked nothing
    for (let t = 0; ; t++) {
      const shutNow = closed.filter(Boolean).length, left = trails.filter((l, k) => !closed[k] && order.some(id => hope(rules, l, P[id][k]))).length;
      const over = shutNow >= ENDS || (limit > 0 && order.some(id => missed[id] >= limit)) || shutNow + left < ENDS, roller = shared ? order[t % order.length] : null;
      const random = Object.fromEntries(order.filter(id => isBot(game, id)).map(id => [id, rng(game.seed, t + ':' + id)]));
      const rollOf = id => random[id] ? rollDice(random[id], faces) : okRoll(seats[id]?.rolls?.[t], faces) ? seats[id].rolls[t] : null;
      const one = shared && !over ? rollOf(roller) : null;
      const rolls = Object.fromEntries(order.map(id => [id, shared ? one : rollOf(id)]));
      const waiting = over ? [] : shared && !one ? [roller] : order.filter(id => !random[id] && !(rolls[id] && seats[id]?.log?.[t]));
      const st = { ...rules, faces, t, P, trails, closed, rolls, roller, missed, limit, waiting, news, over };
      if (over || waiting.length) return st;
      const next = Object.fromEntries(order.map(id => {
        const both = !shared || id === roller;
        return [id, random[id] ? playBot(st, P[id], rolls[id], random[id], both) : play(st, P[id], rolls[id], seats[id].log[t], both)];
      }));
      if (shared && next[roller].flat().length === P[roller].flat().length) missed[roller]++;
      P = next;
      // Trails close at the end of the round, so everyone gets the same chance at a closing number.
      news = trails.flatMap((l, k) => { const by = closed[k] ? [] : order.filter(id => shut(l, P[id][k])); return by.length ? [{ k, by }] : []; });
      closed = closed.map((was, k) => was || news.some(x => x.k === k));
    }
  }
  const api = { SEED, CLOSING, known, COLORS, BIG_TABLE, trailsFor, rollDice, last, need, penalty, open, filled, column, moves, mark, play, score, closes, rank, isBot, replay };
  if (typeof module !== 'undefined') module.exports = api; else root.Engine = api;
})(globalThis);
