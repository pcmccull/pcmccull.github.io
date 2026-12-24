// El Capitan Dice rules engine. Pure functions: the whole game is replayed from
// each player's own record of rolls and steps, so no two devices write the same data.
(function (root) {
  const TRAILS = [
    { name: 'Heather', n: [6, 3, 8, 5, 10, 7, 2, 9, 6, 11, 4, 8], huts: [1, 6] },
    { name: 'Fern', n: [8, 11, 6, 9, 4, 7, 12, 5, 8, 3, 10, 6], huts: [1, 6] },
    { name: 'Clay', n: [7, 4, 9, 2, 6, 8, 5, 11, 7, 10, 3, 9], huts: [3, 7] },
    { name: 'Ice', n: [7, 10, 5, 12, 8, 6, 9, 3, 7, 4, 11, 5], huts: [3, 7] },
  ];
  const SUMMIT = 11, NEED = 5, FLAG = 10, MAX_STUMBLES = 4, STUMBLE = 4, MAX_BOOTS = 3;
  const points = i => i < 4 ? 1 : i < 8 ? 2 : i < 11 ? 3 : FLAG;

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
  const rollDice = (r = Math.random) => Array.from({ length: 6 }, () => 1 + Math.floor(r() * 6));
  const okRoll = r => Array.isArray(r) && r.length === 6 && r.every(x => Number.isInteger(x) && x >= 1 && x <= 6);
  const newPlayer = () => ({ marks: [[], [], [], []], boots: 1, stumbles: 0 });
  const copy = p => ({ ...p, marks: p.marks.map(m => [...m]) });
  const canStand = (p, k, i, closed) =>
    !closed[k] && i > (p.marks[k].at(-1) ?? -1) && (i < SUMMIT || p.marks[k].length >= NEED);

  function moves(p, closed, fits) {
    const out = [];
    TRAILS.forEach((tr, k) => tr.n.forEach((n, i) => {
      const f = canStand(p, k, i, closed) && fits(k, n);
      if (f) out.push({ k, i, boot: f === 'boot' });
    }));
    return out;
  }
  const callMoves = (p, closed, r) => moves(p, closed, (k, n) => {
    const d = Math.abs(n - r[0] - r[1]);
    return d === 0 || (d === 1 && p.boots > 0 && 'boot');
  });
  const extraMoves = (p, closed, r) => moves(p, closed, (k, n) => n === r[0] + r[2 + k] || n === r[1] + r[2 + k]);
  const find = (list, s) => Array.isArray(s) && s.length === 2 ? list.find(m => m.k === s[0] && m.i === s[1]) : undefined;

  function step(p, m) {
    const q = copy(p);
    q.marks[m.k].push(m.i);
    if (m.boot) q.boots--;
    if (TRAILS[m.k].huts.includes(m.i)) q.boots = Math.min(MAX_BOOTS, q.boots + 1);
    return q;
  }
  // One player's turn. An entry is {c:[trail,stone]|[], e:[trail,stone]|[]}; anything illegal counts as staying put.
  function play(p, closed, r, entry, leads) {
    const c = find(callMoves(p, closed, r), entry?.c);
    let q = c ? step(p, c) : copy(p);
    const e = leads ? find(extraMoves(q, closed, r), entry?.e) : undefined;
    if (e) q = step(q, e);
    if (leads && !c && !e) q.stumbles++;
    return { p: q, c, e };
  }
  function score(p) {
    const trails = p.marks.map(m => m.reduce((s, i) => s + points(i), 0));
    const weakest = Math.min(...trails), lost = p.stumbles * STUMBLE;
    return { trails, weakest, lost, total: trails.reduce((a, b) => a + b, 0) + weakest - lost };
  }
  function best(p, list, floor) {
    let pick = null, top = floor;
    for (const m of list) {
      let v = points(m.i) + (TRAILS[m.k].huts.includes(m.i) ? 1 : 0) - (m.boot ? 1 : 0);
      for (let j = (p.marks[m.k].at(-1) ?? -1) + 1; j < m.i; j++) v -= 0.75 * Math.min(3, points(j));
      if (v > top) { top = v; pick = m; }
    }
    return pick;
  }
  function botEntry(p, closed, r, leads) {
    const c = best(p, callMoves(p, closed, r), leads ? -0.2 : -0.6);
    const q = c ? step(p, c) : p;
    const e = leads ? best(q, extraMoves(q, closed, r), c ? -0.6 : -4) : null;
    return { c: c ? [c.k, c.i] : [], e: e ? [e.k, e.i] : [] };
  }
  function isBot(game, id, t) {
    if ((game.bots || []).some(b => b.id === id)) return true;
    let at = -1, on = false;
    for (const [k, v] of Object.entries(game.sub?.[id] || {})) if (+k <= t && +k > at) { at = +k; on = !!v; }
    return on;
  }
  function replay(game, seats) {
    const order = game.order, P = Object.fromEntries(order.map(id => [id, newPlayer()]));
    let closed = [false, false, false, false], last = null;
    for (let t = 0; ; t++) {
      const leader = order[t % order.length];
      const base = { t, leader, P, closed, last, roll: null, waiting: [], phase: 'over' };
      if (closed.filter(Boolean).length >= 2 || order.some(id => P[id].stumbles >= MAX_STUMBLES)) return base;
      let roll = seats[leader]?.rolls?.[t];
      if (!okRoll(roll)) roll = isBot(game, leader, t) ? rollDice(rng(game.seed, t)) : null;
      if (!roll) return { ...base, phase: 'roll', waiting: [leader] };
      const waiting = order.filter(id => !isBot(game, id, t) && !seats[id]?.log?.[t]);
      if (waiting.length) return { ...base, roll, phase: 'move', waiting };
      last = { t, leader, roll, did: {}, summits: [] };
      for (const id of order) {
        const entry = isBot(game, id, t) ? botEntry(P[id], closed, roll, id === leader) : seats[id].log[t];
        const res = play(P[id], closed, roll, entry, id === leader);
        P[id] = res.p;
        last.did[id] = { c: res.c, e: res.e };
      }
      closed = closed.map((was, k) => {
        const now = was || order.some(id => P[id].marks[k].includes(SUMMIT));
        if (now && !was) last.summits.push(k);
        return now;
      });
    }
  }
  const api = { TRAILS, SUMMIT, NEED, FLAG, MAX_STUMBLES, STUMBLE, points, rng, rollDice, callMoves, extraMoves, step, play, score, botEntry, isBot, replay };
  if (typeof module !== 'undefined') module.exports = api; else root.Engine = api;
})(globalThis);
