// El Capitan Dice rules engine. Pure functions: the whole game is replayed from
// each player's own record of rolls and marks, so no two devices write the same data.
(function (root) {
  // A table's seed says which rules it uses, so a game already under way keeps its own.
  // ROLLER tables: penalties never end the game. SLOPES tables: everyone rolls their own dice each round. HILLS tables: the same, on older trails.
  const SEED = 'limit-', ROLLER = 'roller-', SLOPES = 'slopes-', HILLS = 'hills-';
  const is = (seed, kind) => String(seed).startsWith(kind);
  const known = seed => [SEED, ROLLER, SLOPES, HILLS].some(kind => is(seed, kind));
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
  const CLOSING = 3, PENALTY = 2; // a closing number is worth three; a roller who marks nothing loses two
  const trailsFor = game => {
    const big = game.order.length >= BIG_TABLE;
    return is(game.seed, HILLS) ? big ? HILLS_SHORT : HILLS_LONG : big ? SHORT : LONG;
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
  const rollDice = (r = Math.random) => Array.from({ length: 6 }, () => 1 + Math.floor(r() * 6));
  const okRoll = r => Array.isArray(r) && r.length === 6 && r.every(x => Number.isInteger(x) && x >= 1 && x <= 6);

  // A player is one list of marked positions per trail.
  const newPlayer = () => [[], [], [], []];
  const last = marks => marks.at(-1) ?? -1;
  // The last number on a trail closes it for everyone. It takes a few marks on the trail first.
  const need = trail => NEED[trail.length];
  const open = (trail, marks) => marks.length >= need(trail);
  const shut = (trail, marks) => last(marks) === trail.length - 1;
  // Can this player still close the trail? Skipping too much loses the chance for good.
  const hope = (trail, marks) => marks.length + trail.length - 2 - last(marks) >= need(trail);

  // Mark 1 uses both white dice, on any trail. Mark 2 uses one white die plus a trail's own die.
  const moves = (trails, closed, p, r, second) => trails.flatMap((trail, k) => {
    if (closed[k]) return [];
    const ok = second ? [r[0] + r[2 + k], r[1] + r[2 + k]] : [r[0] + r[1]];
    return trail.flatMap((n, i) => i > last(p[k]) && ok.includes(n) && (i < trail.length - 1 || open(trail, p[k])) ? [{ k, i }] : []);
  });
  const mark = (p, m) => p.map((marks, k) => k === m.k ? [...marks, m.i] : marks);
  // An entry is {c:[trail,position]|[], e:[trail,position]|[]}; anything illegal counts as a skip.
  function play(trails, closed, p, r, entry, both = true) {
    for (const [s, second] of [[entry?.c, false], [both && entry?.e, true]]) {
      const m = Array.isArray(s) && s.length === 2 && moves(trails, closed, p, r, second).find(x => x.k === s[0] && x.i === s[1]);
      if (m) p = mark(p, m);
    }
    return p;
  }
  // Bots take the move that skips least, and pass when it skips too much. Facing a penalty, they accept more.
  function playBot(trails, closed, p, r, random, both = true, risk = 0) {
    const before = p;
    for (const second of both ? [false, true] : [false]) {
      const best = moves(trails, closed, p, r, second).map(m => ({ m, skip: m.i - last(p[m.k]) - 1 + random() * 0.9 - (m.i === trails[m.k].length - 1 ? CLOSING - 1 : 0) })).sort((a, b) => a.skip - b.skip)[0];
      if (best && best.skip < (second ? 1.7 + (p === before ? risk : 0) : 2.5)) p = mark(p, best.m);
    }
    return p;
  }

  const closes = (trails, p) => p.filter((marks, k) => shut(trails[k], marks)).length;
  const score = (trails, p, missed = 0) => p.reduce((sum, marks) => sum + marks.length, 0) + closes(trails, p) * (CLOSING - 1) - missed * PENALTY;
  // The longest stretch marked without skipping a number.
  const streak = p => Math.max(...p.map(marks => { let best = 0, run = 0; marks.forEach((i, n) => { run = n && marks[n - 1] === i - 1 ? run + 1 : 1; best = Math.max(best, run); }); return best; }));
  // Most points wins. Ties go to more trails closed, then the longest stretch.
  const rank = (trails, p, missed) => score(trails, p, missed) * 1000 + closes(trails, p) * 100 + streak(p);

  const isBot = (game, id) => (game.bots || []).some(b => b.id === id);
  // One player rolls for the table, and the turn passes around in order. Everyone may use the white dice;
  // only the roller may then use a colored one. A round ends when every player's entry is in.
  function replay(game, seats) {
    const trails = trailsFor(game), order = game.order, shared = is(game.seed, SEED) || is(game.seed, ROLLER);
    const limit = !is(game.seed, SEED) ? 0 : order.length >= BIG_TABLE ? 3 : 4; // one player with this many penalties ends the game; 0 means no limit
    let P = Object.fromEntries(order.map(id => [id, newPlayer()])), closed = trails.map(() => false), news = [];
    const missed = Object.fromEntries(order.map(id => [id, 0])); // times each player rolled and marked nothing
    for (let t = 0; ; t++) {
      const count = closed.filter(Boolean).length, left = trails.filter((l, k) => !closed[k] && order.some(id => hope(l, P[id][k]))).length;
      const over = count >= ENDS || (limit > 0 && order.some(id => missed[id] >= limit)) || count + left < ENDS, roller = shared ? order[t % order.length] : null;
      const random = Object.fromEntries(order.filter(id => isBot(game, id)).map(id => [id, rng(game.seed, t + ':' + id)]));
      const rollOf = id => random[id] ? rollDice(random[id]) : okRoll(seats[id]?.rolls?.[t]) ? seats[id].rolls[t] : null;
      const one = shared && !over ? rollOf(roller) : null;
      const rolls = Object.fromEntries(order.map(id => [id, shared ? one : rollOf(id)]));
      const waiting = over ? [] : shared && !one ? [roller] : order.filter(id => !random[id] && !(rolls[id] && seats[id]?.log?.[t]));
      if (over || waiting.length) return { t, P, trails, closed, rolls, roller, missed, limit, waiting, news, over };
      const next = Object.fromEntries(order.map(id => {
        const both = !shared || id === roller;
        return [id, random[id] ? playBot(trails, closed, P[id], rolls[id], random[id], both, shared ? PENALTY : 0) : play(trails, closed, P[id], rolls[id], seats[id].log[t], both)];
      }));
      if (shared && score(trails, next[roller]) === score(trails, P[roller])) missed[roller]++;
      P = next;
      // Trails close at the end of the round, so everyone gets the same chance at a closing number.
      news = trails.flatMap((l, k) => { const by = closed[k] ? [] : order.filter(id => shut(l, P[id][k])); return by.length ? [{ k, by }] : []; });
      closed = closed.map((was, k) => was || news.some(x => x.k === k));
    }
  }
  const api = { SEED, ROLLER, SLOPES, HILLS, PENALTY, known, COLORS, BIG_TABLE, trailsFor, rollDice, last, need, open, moves, mark, play, score, closes, rank, isBot, replay };
  if (typeof module !== 'undefined') module.exports = api; else root.Engine = api;
})(globalThis);
