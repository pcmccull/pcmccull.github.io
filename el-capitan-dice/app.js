{
const E = window.Engine, $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clean = s => String(s ?? '').trim().slice(0, 14);
const mem = { get(k) { try { return localStorage.getItem('sb-' + k); } catch { return null; } }, set(k, v) { try { v === null ? localStorage.removeItem('sb-' + k) : localStorage.setItem('sb-' + k, v); } catch {} } };
const rid = () => Math.random().toString(36).slice(2, 10);
const MAX = 10;
const BOTS = ['Marmot', 'Ibex', 'Raven', 'Lynx', 'Otter', 'Badger', 'Heron', 'Wolf', 'Hare'];
const BOOT = '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="9" fill="#10272f"/><path d="M6 4h4v5l4 1.6V14H5V9z" fill="#ffd27a"/></svg>';
const device = mem.get('me') || rid(); mem.set('me', device);
let account = null, me = device; // the account id on shared tables, this phone's id otherwise
const setMe = st => { me = (st !== local && account) || device; };

// ---- storage: the same calls work on the shared database or on this phone only ----
const merge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? merge(o[k] || {}, b[k]) : b[k]; return o; };
const local = {
  d: (() => { try { return JSON.parse(mem.get('local')) || {}; } catch { return {}; } })(), cb: null,
  save() { mem.set('local', JSON.stringify(this.d)); setTimeout(() => this.cb?.(), 0); },
  watch(id, cb) { this.cb = () => cb(this.d.game, this.d.seats || {}); setTimeout(() => this.cb?.(), 0); return () => { this.cb = null; }; },
  async create(id, g) { this.d = { game: g, seats: {} }; this.save(); },
  async game(id, patch) { this.d.game = merge(this.d.game, patch); this.save(); },
  async seat(id, pid, v) { this.d.seats[pid] = v; this.save(); },
  async patch(id, pid, v) { this.d.seats[pid] = merge(this.d.seats[pid], v); this.save(); },
  async unseat(id, pid) { delete this.d.seats[pid]; this.save(); },
};
const shared = db => {
  const g = id => db.doc('games/' + id), s = (id, pid) => db.doc(`games/${id}/seats/${pid}`);
  let q = Promise.resolve(); // one write at a time
  const w = f => { const p = q.then(async () => { try { await f(); } catch (e) { if (e?.code !== 'unavailable') throw e; await new Promise(r => setTimeout(r, 400 + Math.random() * 500)); await f(); } }); q = p.catch(() => {}); return p; };
  return {
    tables(cb, err) { return db.collection('games').where('created', '>', Date.now() - 864e5).orderBy('created', 'desc').limit(30).onSnapshot(x => cb(x.docs.map(d => ({ id: d.id, ...d.data() })), x.metadata.fromCache), err); },
    watch(id, cb, err) {
      let game, seats;
      const go = () => seats && game !== undefined && cb(game, seats);
      const a = g(id).onSnapshot(x => { if (!x.exists && x.metadata.fromCache) return; game = x.exists ? x.data() : null; go(); }, err);
      const b = db.collection(`games/${id}/seats`).onSnapshot(x => { seats = Object.fromEntries(x.docs.map(d => [d.id, d.data()])); go(); }, err);
      return () => { a(); b(); };
    },
    create: (id, v) => w(() => g(id).set(v)), game: (id, v) => w(() => g(id).update(v)),
    seat: (id, pid, v) => w(() => s(id, pid).set(v)), patch: (id, pid, v) => w(() => s(id, pid).update(v)),
    unseat: (id, pid) => w(() => s(id, pid).delete()),
  };
};

// ---- state ----
let net = null, store = null, gid = null, stop = null, game = null, seats = {}, view = null, draft = {}, draftKey = '', rolled = '', busy = false, noteT = 0;
const note = (t, keep) => { clearTimeout(noteT); $('note').textContent = t; $('note').hidden = !t; if (t && !keep) noteT = setTimeout(() => note(''), 6000); };
const fail = e => { console.warn(e); note(WHY[e?.code] || (e?.code === 'invalid_argument' ? 'You can watch but not play yet. Ask the owner to invite you as an Editor.' : 'That didn’t save. Check your connection and try again.')); };
const web = window.WebNet || null; // set only on the stand-alone site, where friends join by link
const WHY = { full: 'That table is full.', started: 'That climb has already started. You can watch.', 'in use': 'That hiker is still connected on another phone.', gone: 'That table has gone.' };

// ---- "Nice", "Neat", "Wow" when a step is picked ----
let tts = null, sound = mem.get('sound') !== 'off', lastWord = '';
const soundBtn = () => { $('soundBtn').textContent = sound ? 'Sound on' : 'Sound off'; $('soundBtn').setAttribute('aria-pressed', sound); };
function hush() { try { tts?.stop(); window.speechSynthesis?.cancel(); } catch {} }
function cheer(x, y) {
  const words = ['Nice', 'Neat', 'Wow'].filter(w => w !== lastWord), word = lastWord = words[Math.floor(Math.random() * words.length)];
  const el = document.createElement('span');
  el.className = 'cheer'; el.textContent = word + '!'; el.setAttribute('aria-hidden', 'true');
  el.style.left = Math.max(60, Math.min(innerWidth - 60, x)) + 'px'; el.style.top = Math.max(60, y - 34) + 'px';
  document.body.append(el); setTimeout(() => el.remove(), 900);
  if (!sound) return;
  if (tts) { tts.speak(word + '!', { language: 'en' }).catch(() => {}); return; }
  try { const u = new SpeechSynthesisUtterance(word + '!'); u.lang = 'en-US'; u.rate = 1.1; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch {}
}
const act = f => async (...a) => { if (busy) return; busy = true; try { await f(...a); } catch (e) { fail(e); } finally { busy = false; paint(); } };
const mine = () => Object.keys(seats).filter(id => seats[id].o === me).sort((a, b) => (seats[a].at || 0) - (seats[b].at || 0));
const nameOf = id => clean(seats[id]?.name || (game?.bots || []).find(b => b.id === id)?.name) || 'Hiker';
const myName = () => clean($('name').value) || 'Hiker';
const show = id => { for (const x of ['home', 'lobby', 'game']) $(x).hidden = x !== id; $('leaveBtn').hidden = id === 'home'; };

function open(id, st) {
  stop?.(); setMe(st); store = st; gid = id; game = null; seats = {}; view = null; draft = {}; rolled = '';
  mem.set('last', null); mem.set('at', (st === local ? 'L' : 'S') + id);
  if (web) history.replaceState(null, '', st === web ? '#' + id : location.pathname);
  const t = setTimeout(() => note('Still trying to reach the table…', true), 10000);
  stop = st.watch(id, (g, s) => {
    clearTimeout(t); if ($('note').textContent.startsWith('Still')) note('');
    if (!g) { leave(); note('No table with that code right now. Check the code and try again.'); return; }
    game = g; seats = s; paint();
  }, e => { clearTimeout(t); fail(e); });
}
function leave() {
  // Leaving in the middle of a climb keeps the way back on the home screen.
  mem.set('last', now && now.st.phase !== 'over' && mine().length ? mem.get('at') : null); now = null; paintBack();
  stop?.(); stop = null; gid = null; game = null; seats = {}; mem.set('at', null); if (web) history.replaceState(null, '', location.pathname); show('home'); scrollTo(0, 0);
}
const paintBack = () => { const l = mem.get('last'); $('backBtn').hidden = !l || (l[0] === 'L' ? !local.d.game : !net); };

const seatDoc = (name, at = Date.now()) => ({ o: me, name, at, rolls: {}, log: {} });
const create = async (st, bots, names, extra = {}) => {
  setMe(st);
  const id = st.code?.() || rid(), now = Date.now();
  await st.create(id, { created: now, by: me, host: names[0], bots, open: true, seed: rid(), ...extra });
  for (const [i, n] of names.entries()) await st.seat(id, i ? me + '-' + rid() : me, seatDoc(n, now + i));
  return id;
};

// ---- lobby ----
const inviteUrl = () => `${location.origin}${location.pathname}#${gid}`;
function paintLobby() {
  const typed = $('joinName'), focus = typed && document.activeElement === typed; if (typed) { $('name').value = typed.value; mem.set('name', typed.value); }
  const ids = Object.keys(seats).sort((a, b) => (seats[a].at || 0) - (seats[b].at || 0)), bots = game.bots || [], n = ids.length + bots.length, my = mine(), onPhone = store === local;
  $('lobbyT').textContent = onPhone ? 'Who is climbing?' : `${clean(game.host) || 'Hiker'}’s table`;
  $('lobbyP').textContent = onPhone ? 'Add friends to pass this phone around, or add bots.' : web ? 'Friends scan the square with their phone camera, or open the game and type the room code. Start when everyone is here.' : 'Friends open this same page and tap Join. Start when everyone is here.';
  const ask = web && !onPhone ? gid : '';
  if ($('ask').dataset.code !== ask) { $('ask').dataset.code = ask; $('ask').hidden = !ask; $('ask').innerHTML = ask ? `<div>${web.qr(inviteUrl())}</div><p>Room code<b class="slab">${esc(ask)}</b></p>` : ''; }
  $('seats').innerHTML = ids.map(id => `<div class="item"><span>${seats[id].o === me && id !== me ? `<input id="n-${esc(id)}" data-name="${esc(id)}" maxlength="14" aria-label="Name of a player on this phone" value="${esc(nameOf(id))}">` : esc(nameOf(id)) + (id === me ? '<small>You</small>' : '')}</span>${seats[id].o === me && id !== me ? `<button data-do="unseat" data-id="${esc(id)}">Remove</button>` : ''}</div>`).join('')
    + bots.map(b => `<div class="item"><span>${esc(clean(b.name))}<small>Bot</small></span>${my.length ? `<button data-do="unbot" data-id="${esc(b.id)}">Remove</button>` : ''}</div>`).join('');
  $('lobbyB').innerHTML = (web && !onPhone ? '<button data-do="invite">Send a link</button>' : '') + (my.length
    ? `<button data-do="bot" ${n >= MAX ? 'disabled' : ''}>Add a bot</button><button data-do="extra" ${n >= MAX ? 'disabled' : ''}>Add someone on this phone</button><button class="go" data-do="start" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'Needs two hikers' : 'Start climbing'}</button>`
    : `<input id="joinName" maxlength="14" aria-label="Your name" placeholder="Your name" value="${esc($('name').value)}"><button class="go" data-do="join" ${n >= MAX ? 'disabled' : ''}>${n >= MAX ? 'Table is full' : 'Join this table'}</button>`);
  if (focus) { const i = $('joinName'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }
}

// ---- game ----
const pips = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
const die = (n, bg, fg, label) => `<svg viewBox="0 0 42 42" role="img" aria-label="${label} ${n}"><rect x="1" y="1" width="40" height="39" rx="9" fill="#0006"/><rect x="1" y="0" width="40" height="38" rx="9" fill="${bg}"/>${pips[n].map(p => `<circle cx="${11 + p % 3 * 10}" cy="${9 + Math.floor(p / 3) * 10}" r="3.7" fill="${fg}"/>`).join('')}</svg>`;
const posX = i => (i + .5) / 12 * 100, posY = i => i % 2 ? 28 : 72;

function current(st) { // the seat on this phone that has to act now
  return [st.leader, ...mine()].find(id => st.waiting.includes(id) && seats[id]?.o === me) || null;
}
function paintGame() {
  const st = E.replay(game, seats), actor = current(st), my = mine().filter(id => game.order.includes(id)), over = st.phase === 'over';
  const key = `${st.t}:${st.phase}:${actor}`;
  if (key !== draftKey) { draftKey = key; draft = {}; view = null; }
  const who = game.order.includes(view) ? view : actor || my[0] || game.order[0];
  const leads = who === st.leader, playing = who === actor && st.phase === 'move';
  let p = st.P[who], list = [], stage = 'call';
  if (playing) {
    const calls = E.callMoves(p, st.closed, st.roll);
    if (draft.c?.length && leads) p = E.step(p, calls.find(m => m.k === draft.c[0] && m.i === draft.c[1]));
    if (leads && draft.c) { stage = 'extra'; list = E.extraMoves(p, st.closed, st.roll); } else list = calls;
  }
  const picked = stage === 'extra' ? draft.e : draft.c, sc = E.score(p);

  $('who').innerHTML = game.order.map(id => {
    const s = over ? 'Finished' : st.waiting.includes(id) ? (st.phase === 'roll' ? 'Rolling' : 'Choosing') : st.phase === 'roll' ? 'Ready' : 'Done';
    return `<button data-do="view" data-id="${esc(id)}" aria-pressed="${id === who}">${esc(nameOf(id))}<span class="slab">${E.score(st.P[id]).total}</span><small>${id === st.leader && !over ? 'Leader, ' + s.toLowerCase() : s}</small></button>`;
  }).join('');

  const L = st.last, did = L && Object.entries(L.did).filter(([, d]) => d.c || d.e).map(([id, d]) => `${nameOf(id)} ${[d.c, d.e].filter(Boolean).map(m => `${E.TRAILS[m.k].name} ${E.TRAILS[m.k].n[m.i]}`).join(' and ')}`);
  $('say').textContent = over ? '' : who !== actor && view ? `${nameOf(who)}’s sheet` : L?.summits.length ? `${L.summits.map(k => E.TRAILS[k].name).join(' and ')} summit reached. That trail is closed.` : my.length > 1 && actor ? `${nameOf(actor)}, it’s your move` : L ? `Last turn: ${(did.length > 3 ? did.slice(0, 3).join(', ') + ` and ${did.length - 3} more` : did.join(', ')) || 'nobody moved'}` : 'Everyone starts at the bottom, on the left.';

  $('sheet').innerHTML = E.TRAILS.map((tr, k) => {
    const marks = p.marks[k], at = marks.at(-1) ?? -1, pts = l => l.map(i => `${posX(i)},${posY(i)}`).join(' ');
    return `<section class="trail ${st.closed[k] ? 'shut' : ''}" style="--c:var(--t${k})" aria-label="${tr.name} trail"><header><b>${tr.name} ${sc.trails[k]}</b><span>2 each</span><span>3 each</span><span>10</span></header>
    <div class="path"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts(tr.n.map((_, i) => i))}"/><polyline class="done" points="${pts(marks)}"/></svg>${tr.n.map((n, i) => {
      const m = list.find(x => x.k === k && x.i === i), pick = picked?.[0] === k && picked[1] === i, on = marks.includes(i), hut = tr.huts.includes(i);
      const cls = [i === 11 && 'top', on ? 'on' : (i < at || st.closed[k]) && 'gone', m && 'can', m?.boot && 'boot', pick && 'pick'].filter(Boolean).join(' ');
      return `<button class="stone ${cls}" style="left:${posX(i)}%;top:${posY(i)}%" ${m ? '' : 'disabled'} data-do="stone" data-k="${k}" data-i="${i}" aria-label="${tr.name} ${n}${i === 11 ? ', summit' : ''}${hut ? ', earns a boot' : ''}${on ? ', climbed' : m ? m.boot ? ', costs a boot' : ', available' : ''}"><i>${n}</i>${hut && !on ? BOOT : ''}</button>`;
    }).join('')}</div></section>`;
  }).join('');

  // dice and buttons
  const r = st.roll, rk = r && `${gid}${st.t}`, fresh = rk && rk !== rolled; if (fresh) rolled = rk;
  const dice = r ? `<div id="dice" class="${fresh ? 'roll' : ''}">${die(r[0], '#fff5e8', '#10272f', 'White die')}${die(r[1], '#fff5e8', '#10272f', 'White die')}<b class="plus">= ${r[0] + r[1]}</b>${E.TRAILS.map((tr, k) => st.closed[k] ? '' : die(r[2 + k], `var(--t${k})`, '#fff5e8', tr.name + ' die')).join('')}</div>` : '';
  const boots = `${p.boots} ${p.boots === 1 ? 'boot' : 'boots'}, ${p.stumbles} of 4 stumbles`;
  let text = '', btn = '';
  if (over) btn = `<div class="row">${game.next ? '<button class="go" data-do="next">Go to the rematch</button>' : my.length ? '<button class="go" data-do="again">Play again</button>' : ''}<button data-do="leave">Back to tables</button></div>`;
  else if (actor && who !== actor) btn = '<button class="go" data-do="view" data-id="">Back to my sheet</button>';
  else if (st.phase === 'roll' && actor) { text = `${my.length > 1 ? nameOf(actor) + ', you lead' : 'You lead'} this turn. ${boots}.`; btn = '<button class="go" data-do="roll">Roll the dice</button>'; }
  else if (playing) {
    const sum = r[0] + r[1];
    if (stage === 'call') {
      text = `${list.length ? `Step on ${/^(8|11)$/.test(sum) ? 'an' : 'a'} ${sum}${list.some(m => m.boot) ? ', or use a boot on a dashed stone' : ''}.` : `No ${sum} in reach.`} ${boots}.`;
      btn = leads ? '<button data-do="skip">Skip the white dice</button>' : `<button class="go" data-do="done">${draft.c ? 'Take this step' : 'Stay put'}</button>`;
    } else {
      const none = !draft.c.length && !draft.e;
      text = `${list.length ? 'Second step: one white die plus a trail die.' : 'No second step fits.'}${none ? ' Staying put is a stumble, minus 4.' : ''}`;
      btn = `<div class="row"><button data-do="undo">Undo</button><button class="go" data-do="done">${none ? 'Stumble' : 'Finish turn'}</button></div>`;
    }
  } else {
    const names = st.waiting.map(nameOf);
    text = `Waiting for ${names.length > 3 ? names.length + ' hikers' : names.join(', ')}${st.phase === 'roll' ? ' to roll' : ''}.`;
  }
  // Someone back on a new phone, or in a different browser, picks their own name to get their seat.
  if (!over && !my.length) btn += `<p>Were you playing? Tap your name to get your seat back.</p><div class="row">${game.order.filter(id => seats[id]).map(id => `<button data-do="claim" data-id="${esc(id)}">I’m ${esc(nameOf(id))}</button>`).join('')}</div>`;
  // Only tables from before this option was removed can have a bot in someone's seat.
  const away = !over && my.find(id => E.isBot(game, id, st.t + 1));
  if (away) btn += `<button class="go" data-do="back" data-id="${esc(away)}">Take my seat back from the bot</button>`;
  $('tray').innerHTML = dice + (text ? `<p>${esc(text)}</p>` : '') + btn;

  $('end').hidden = !over;
  if (over) {
    const rows = game.order.map(id => ({ id, s: E.score(st.P[id]) })).sort((a, b) => b.s.total - a.s.total), top = rows.filter(x => x.s.total === rows[0].s.total);
    $('end').innerHTML = `<h2>${esc(top.map(x => nameOf(x.id)).join(' and '))} ${top.length > 1 ? 'share the win' : top[0].id === me && my.length === 1 ? 'won, that’s you' : 'wins the climb'}</h2><div class="list">${rows.map(({ id, s }) => `<div class="item"><span>${esc(nameOf(id))}<small>${s.trails.map((v, k) => `${E.TRAILS[k].name} ${v}`).join(', ')}, weakest again ${s.weakest}${s.lost ? `, stumbles −${s.lost}` : ''}</small></span><b class="slab">${s.total}</b></div>`).join('')}</div>`;
  }
  return { st, actor, leads, stage };
}
let now = null;
function paint() {
  if (!gid || !game) return;
  if (game.open) { show('lobby'); paintLobby(); now = null; }
  else {
    const f = document.activeElement?.dataset, sel = f?.do && ['do', 'id', 'k', 'i'].filter(x => f[x] !== undefined).map(x => `[data-${x}="${CSS.escape(f[x])}"]`).join('');
    const sx = $('who').scrollLeft;
    show('game'); now = paintGame();
    $('who').scrollLeft = sx; if (sel) document.querySelector(sel)?.focus({ preventScroll: true });
  }
}

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const doing = {
  bot: act(async () => { const b = game.bots || [], name = BOTS.find(n => !b.some(x => x.name === n)) || 'Bot'; await store.game(gid, { bots: [...b, { id: 'bot-' + rid(), name }] }); }),
  unbot: act(async d => store.game(gid, { bots: game.bots.filter(b => b.id !== d.id) })),
  extra: act(async () => store.seat(gid, me + '-' + rid(), seatDoc(`Hiker ${Object.keys(seats).length + 1}`))),
  unseat: act(async d => store.unseat(gid, d.id)),
  join: act(async () => { $('name').value = $('joinName').value; mem.set('name', $('name').value); await store.seat(gid, me, seatDoc(myName())); }),
  start: act(async () => store.game(gid, { open: false, order: shuffle([...Object.keys(seats), ...(game.bots || []).map(b => b.id)]).slice(0, MAX) })),
  view: d => { view = d.id || null; paint(); },
  roll: act(async () => { const { st, actor } = now; if (actor && st.phase === 'roll') await store.patch(gid, actor, { rolls: { [st.t]: E.rollDice() } }); }),
  stone: (d, el) => {
    const s = [+d.k, +d.i], { leads, stage } = now;
    if (stage === 'extra') draft.e = String(draft.e) === String(s) ? undefined : s;
    else draft.c = !leads && String(draft.c) === String(s) ? undefined : s;
    const got = String(stage === 'extra' ? draft.e : draft.c) === String(s), box = el.getBoundingClientRect();
    paint();
    if (got) cheer(box.left + box.width / 2, box.top);
  },
  skip: () => { draft.c = []; paint(); },
  undo: () => { if (draft.e) draft.e = undefined; else draft = {}; paint(); },
  done: act(async () => { const { st, actor } = now; if (actor && st.phase === 'move') await store.patch(gid, actor, { log: { [st.t]: { c: draft.c || [], e: draft.e || [] } } }); }),
  back: act(async d => store.game(gid, { sub: { [d.id]: { [now.st.t + 1]: 0 } } })),
  claim: act(async d => store.patch(gid, d.id, { o: me })),
  again: act(async () => {
    const names = mine().filter(id => game.order.includes(id)).map(nameOf), old = gid, st = store;
    const id = await create(st, game.bots || [], names);
    if (st !== local) await st.game(old, { next: id });
    open(id, st);
  }),
  next: act(async () => { const id = game.next, n = nameOf(mine()[0]), st = store; open(id, st); if (mine().length || n) await st.seat(id, me, seatDoc(n)); }),
  invite: async () => {
    const url = inviteUrl();
    try { if (navigator.share) await navigator.share({ title: 'El Capitan Dice', text: 'Come climb with me', url }); else { await navigator.clipboard.writeText(url); note('Invite link copied.'); } }
    catch (e) { if (e?.name !== 'AbortError') note(url, true); }
  },
  code: d => goCode($('code').value),
  leave: () => leave(),
  table: d => open(d.id, net),
};
document.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (b && !b.disabled) doing[b.dataset.do]?.({ ...b.dataset }, b); });
document.addEventListener('change', e => { const id = e.target.dataset?.name; if (id && seats[id]) store.patch(gid, id, { name: clean(e.target.value) || 'Hiker' }).catch(fail); });
$('rulesBtn').onclick = () => $('rules').showModal();
$('rulesX').onclick = () => $('rules').close();
$('leaveBtn').onclick = act(async () => { if (game?.open && store !== local) for (const id of mine()) await store.unseat(gid, id); leave(); });
$('backBtn').onclick = () => { const l = mem.get('last'); if (l) open(l.slice(1), l[0] === 'L' ? local : net); };
paintBack();
$('name').value = mem.get('name') || '';
$('name').oninput = () => mem.set('name', $('name').value);
$('soloBtn').onclick = act(async () => open(await create(local, [{ id: 'bot-1', name: 'Marmot' }], [myName()]), local));
$('newBtn').onclick = act(async () => open(await create(net, [], [myName()]), net));

$('soundBtn').onclick = () => { sound = !sound; mem.set('sound', sound ? 'on' : 'off'); if (!sound) hush(); soundBtn(); };
soundBtn();
function goCode(v) { const c = String(v).trim().toUpperCase().replace('#', ''); if (web.valid(c)) open(c, web); else note('Room codes have six letters and numbers.'); }

const was = mem.get('at');
if (was?.[0] === 'L' && local.d.game && !(web && location.hash)) open(was.slice(1), local);
(async () => {
  if (web) {
    account = await web.account(); net = web; paintBack(); web.onStatus = up => note(up ? '' : 'Lost the connection. Trying again…', !up); $('newBtn').disabled = false;
    $('tablesT').textContent = 'Join a friend';
    $('tables').innerHTML = '<label for="code">Room code<input id="code" maxlength="7" autocapitalize="characters" autocomplete="off" spellcheck="false"></label><button data-do="code">Join with code</button>';
    $('code').onkeydown = e => { if (e.key === 'Enter') goCode($('code').value); };
    addEventListener('hashchange', () => { const c = location.hash.slice(1); if (web.valid(c) && c !== gid) open(c, web); });
    if (location.hash) goCode(location.hash); else if (was?.[0] === 'S' && !gid) goCode(was.slice(1));
    return;
  }
  window.claude?.use?.('tts').then(t => { tts = t; }).catch(() => {});
  const db = await window.claude?.use?.('db');
  if (!db) { $('tables').innerHTML = '<p>Shared tables need you to be signed in to Claude. You can still play on this phone.</p>'; return; }
  const user = await window.claude.use('user'), id = await user?.id();
  account = id || null;
  net = shared(db); paintBack(); $('newBtn').disabled = false;
  if (was?.[0] === 'S' && !gid) open(was.slice(1), net);
  const late = setTimeout(() => { $('tables').innerHTML = '<p>Can’t reach the tables yet. Still trying.</p>'; }, 10000);
  net.tables((all, cached) => {
    if (cached && !all.length) return;
    clearTimeout(late);
    const l = all.filter(g => g.open);
    $('tables').innerHTML = l.map(g => `<div class="item"><span>${esc(clean(g.host) || 'Hiker')}’s table</span><button data-do="table" data-id="${esc(g.id)}">Open</button></div>`).join('') || '<p>No tables open. Start one and your friends will see it here.</p>';
  }, e => { clearTimeout(late); $('tables').innerHTML = '<p>Shared tables aren’t available right now.</p>'; console.warn(e); });
})();
}
