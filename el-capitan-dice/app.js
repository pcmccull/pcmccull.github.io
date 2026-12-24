{
const E = window.Engine, $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clean = s => String(s ?? '').trim().slice(0, 14);
const mem = { get(k) { try { return localStorage.getItem('sb-' + k); } catch { return null; } }, set(k, v) { try { v === null ? localStorage.removeItem('sb-' + k) : localStorage.setItem('sb-' + k, v); } catch {} } };
const rid = () => Math.random().toString(36).slice(2, 10);
const MAX = 10;
const BOTS = ['Marmot', 'Ibex', 'Raven', 'Lynx', 'Otter', 'Badger', 'Heron', 'Wolf', 'Hare'];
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
const WHY = { full: 'That table is full.', started: 'That game has already started. You can watch.', 'in use': 'That player is still connected on another phone.', gone: 'That table has gone.' };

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
const seated = () => Object.keys(seats).sort((a, b) => (seats[a].at || 0) - (seats[b].at || 0));
const mine = () => seated().filter(id => seats[id].o === me);
const nameOf = id => clean(seats[id]?.name || (game?.bots || []).find(b => b.id === id)?.name) || 'Player';
// The host is whoever started the table. The job stays with that seat, so it follows the host to a new phone, and
// passes to the next person in line only if the host leaves before the game starts.
const hostOwner = () => { const s = seats[game.by]; return s ? s.o : store === web && !game.left ? game.by : seats[seated()[0]]?.o; };
const isHost = () => store === local || hostOwner() === me;
const hostName = () => nameOf(seats[game.by] ? game.by : seated().find(id => seats[id].o === hostOwner()));
const myName = () => clean($('name').value) || 'Player';
const show = id => { for (const x of ['home', 'lobby', 'game']) $(x).hidden = x !== id; $('leaveBtn').hidden = id === 'home'; };

function open(id, st) {
  stop?.(); setMe(st); store = st; gid = id; game = null; seats = {}; view = null; draft = {}; rolled = '';
  mem.set('last', null); mem.set('at', (st === local ? 'L' : 'S') + id);
  if (web) history.replaceState(null, '', st === web ? '#' + id : location.pathname);
  const t = setTimeout(() => note('Still trying to reach the table…', true), 10000);
  stop = st.watch(id, (g, s) => {
    clearTimeout(t); if ($('note').textContent.startsWith('Still')) note('');
    if (!g) { leave(); note('No table with that code right now. Check the code and try again.'); return; }
    if (!E.known(g.seed)) { // started with the first version's rules
      if (web) { stop(); location.replace('v1/' + (st === web ? '#' + id : '')); return; }
      leave(); note('That table used the old rules. Start a new one.'); return;
    }
    game = g; seats = s; paint();
  }, e => { clearTimeout(t); fail(e); });
}
function leave() {
  // Leaving in the middle of a game keeps the way back on the home screen.
  mem.set('last', now && !now.st.over && mine().length ? mem.get('at') : null); now = null; paintBack();
  stop?.(); stop = null; gid = null; game = null; seats = {}; mem.set('at', null); if (web) history.replaceState(null, '', location.pathname); show('home'); scrollTo(0, 0);
}
const paintBack = () => { const l = mem.get('last'); $('backBtn').hidden = !l || (l[0] === 'L' ? !local.d.game : !net); };

const seatDoc = (name, at = Date.now()) => ({ o: me, name, at, rolls: {}, log: {} });
const create = async (st, bots, names, extra = {}) => {
  setMe(st);
  const id = st.code?.() || rid(), now = Date.now();
  await st.create(id, { created: now, by: me, host: names[0], bots, open: true, seed: E.SEED + rid(), ...extra });
  for (const [i, n] of names.entries()) await st.seat(id, i ? me + '-' + rid() : me, seatDoc(n, now + i));
  return id;
};

// ---- lobby ----
// Rewrites part of the page only when it changed, and keeps whatever is being typed there.
let painting = false;
function put(el, html) {
  if (el.shown === html) return;
  const a = document.activeElement, typing = el.contains(a) && a.tagName === 'INPUT' && a.id ? { id: a.id, v: a.value, s: a.selectionStart, e: a.selectionEnd } : null;
  painting = true; el.innerHTML = el.shown = html; painting = false;
  const i = typing && $(typing.id); if (i) { i.value = typing.v; i.focus(); i.setSelectionRange(typing.s, typing.e); }
}
const inviteUrl = () => `${location.origin}${location.pathname}#${gid}`;
function paintLobby() {
  const typed = $('joinName'); if (typed) { $('name').value = typed.value; mem.set('name', typed.value); }
  const ids = seated(), bots = game.bots || [], n = ids.length + bots.length, my = mine(), onPhone = store === local, host = isHost() && my.length > 0;
  $('lobbyT').textContent = onPhone ? 'Who is playing?' : `${seated().length ? hostName() : clean(game.host) || 'Player'}’s table`;
  $('lobbyP').textContent = onPhone ? 'Add friends to pass this phone around, or add bots.' : (web ? 'Friends scan the square with their phone camera, or open the game and type the room code.' : 'Friends open this same page and tap Join.') + (host ? ' Tap a name to change it. Start when everyone is here.' : '');
  const ask = web && !onPhone ? gid : '';
  if ($('ask').dataset.code !== ask) { $('ask').dataset.code = ask; $('ask').hidden = !ask; $('ask').innerHTML = ask ? `<div>${web.qr(inviteUrl())}</div><p>Room code<b class="slab">${esc(ask)}</b></p>` : ''; }
  // The host can change every name. Others can only name the people sharing their phone.
  const row = (id, name, small, edit, remove) => `<div class="item"><span>${edit ? `<input id="n-${esc(id)}" data-name="${esc(id)}" maxlength="14" autocomplete="off" aria-label="Name of ${esc(name)}" value="${esc(name)}">` : esc(name)}${small ? `<small>${small}</small>` : ''}</span>${remove ? `<button data-do="${remove}" data-id="${esc(id)}">Remove</button>` : ''}</div>`;
  put($('seats'), ids.map(id => { const guest = seats[id].o === me && id !== me; return row(id, nameOf(id), [id === me && 'You', !onPhone && id === game.by && 'host'].filter(Boolean).join(', ').replace(/^h/, 'H'), host || guest, guest && 'unseat'); }).join('')
    + bots.map(b => row(b.id, clean(b.name), 'Bot', host, my.length && 'unbot')).join(''));
  put($('lobbyB'), (web && !onPhone ? '<button data-do="invite">Send a link</button>' : '') + (my.length
    ? `<button data-do="bot" ${n >= MAX ? 'disabled' : ''}>Add a bot</button><button data-do="extra" ${n >= MAX ? 'disabled' : ''}>Add someone on this phone</button>${host ? `<button class="go" data-do="start" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'Needs two players' : 'Start'}</button>` : `<p class="wait">Waiting for ${esc(hostName())} to start</p>`}`
    : `<input id="joinName" maxlength="14" aria-label="Your name" placeholder="Your name" value="${esc($('name').value)}"><button class="go" data-do="join" ${n >= MAX ? 'disabled' : ''}>${n >= MAX ? 'Table is full' : 'Join this table'}</button>`));
}

// ---- game ----
const pips = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
const ROLLER = '<svg viewBox="0 0 20 20" role="img" aria-label="Rolling"><rect width="20" height="20" rx="5" fill="#f3c66f" stroke="#10272f"/><g fill="#10272f"><circle cx="6" cy="6" r="2"/><circle cx="10" cy="10" r="2"/><circle cx="14" cy="14" r="2"/></g></svg>';
const die = (n, k, cls = '') => { const bg = k < 0 ? '#fff' : `var(--t${k})`, fg = k < 0 ? '#10272f' : '#fff', label = k < 0 ? 'White die' : E.COLORS[k] + ' die'; return `<svg class="${cls}" viewBox="0 0 42 42" role="img" aria-label="${label} ${n}"><rect x="1" y="1" width="40" height="39" rx="9" fill="#1d3350"/><rect x="1" y="0" width="40" height="38" rx="9" fill="${bg}"/>${pips[n].map(p => `<circle cx="${11 + p % 3 * 10}" cy="${9 + Math.floor(p / 3) * 10}" r="3.7" fill="${fg}"/>`).join('')}</svg>`; };
const DOG = '<svg class="dog" viewBox="0 14.8 290 297.2" aria-hidden="true"><use href="#dogArt"/></svg>';
// A trail is a house: its first number is under the roof and its closing number is the door. A number that can be
// marked now says what it adds to the score and how many numbers it skips.
// A column's points on their own, closing number included, and what one mark in it added.
const pts = (st, p, k) => E.score(st, p.map((x, j) => j === k ? x : []));
const added = (st, p, k, j) => pts(st, p.map(x => x.slice(0, j + 1)), k) - pts(st, p.map(x => x.slice(0, j)), k);
const age = () => `style="animation-delay:-${Date.now() - doneAt}ms"`; // so that a repaint doesn't restart a change that is showing
// `was` and `now` are the column's points before and after the marks just sent.
function trail(st, p, k, list, picks, was, now) {
  const l = st.trails[k], marks = p[k], shut = st.closed[k];
  return `<section class="trail ${shut ? 'shut' : ''}" style="--c:var(--t${k})" aria-label="${E.COLORS[k]} trail"><p>${now !== was ? `<b class="moved" ${age()}>${was} → ${now}</b>` : `${now} <small>${now === 1 ? 'point' : 'points'}</small>`}</p><div class="house">${l.map((n, i) => {
    const on = marks.includes(i), end = i === l.length - 1, m = list.find(m => m.k === k && m.i === i), open = E.open(st, l, marks), need = E.need(st, l);
    const cls = [end && 'end', on ? 'on' : i < E.last(marks) && 'gone', m && 'can', on && picks.some(x => x?.[0] === k && x[1] === i) && 'new'].filter(Boolean).join(' ');
    const gain = m && E.score(st, E.mark(p, m)) - E.score(st, p), skips = i - E.last(marks) - 1;
    const note = m ? `<small>+${gain}${skips ? `<em>skips ${skips}</em>` : ''}</small>`
      : end && !shut && !on ? `<small>Close${open ? st.stack ? `<br>+${E.CLOSING}` : '' : `<span class="dots">${Array.from({ length: need }, (_, j) => `<i class="${j < marks.length ? 'hit' : ''}"></i>`).join('')}</span>`}</small>` : '';
    const worth = on ? `<small class="worth">+${added(st, p, k, marks.indexOf(i))}</small>` : '';
    return `<button class="stone ${cls}" ${m ? '' : 'disabled'} data-do="stone" data-k="${k}" data-i="${i}" aria-label="${E.COLORS[k]} ${n}${end ? `, closes the trail${open ? '' : `, ${marks.length} of ${need} marks`}` : ''}${on ? ', marked' : m ? `, available, adds ${gain}${skips ? `, skips ${skips}` : ''}` : ''}"><span>${n}</span>${note}${worth}</button>`;
  }).join('')}</div>${shut ? '<b>Closed</b>' : ''}</section>`;
}
// One small box for each penalty a player can take, crossed once it's taken.
const penalties = (st, id, n = st.missed[id]) => st.limit ? `<span class="pen" role="img" aria-label="${n} of ${st.limit} penalties">${Array.from({ length: st.limit }, (_, i) => `<i class="${i < n ? 'hit' : ''}"></i>`).join('')}</span>` : '';
const list = l => l.length > 1 ? l.slice(0, -1).join(', ') + ' and ' + l.at(-1) : l[0];
function paintGame() {
  // Just after Done, that round stays up for a moment, so its points are seen before the next roll.
  const held = hold && Date.now() < hold.until && hold.gid === gid, st = held ? hold.st : E.replay(game, seats), my = mine().filter(id => game.order.includes(id)), actor = held ? null : my.find(id => st.waiting.includes(id)) || null;
  const roll = actor && st.rolls[actor], key = `${st.t}:${!!roll}:${actor}`;
  if (!held && key !== draftKey) { draftKey = key; draft = {}; view = null; }
  const who = held ? hold.who : game.order.includes(view) ? view : actor || my[0] || game.order[0], playing = who === actor && !!roll;
  // Mark 1 is open until it is taken or skipped, then mark 2. With no first mark to take, go straight to the second.
  // Only the roller gets mark 2, except at older tables, where everyone has their own dice.
  const both = !st.roller || who === st.roller;
  let p = st.P[who], can = [], second = false;
  if (playing) {
    const first = E.moves(st, p, roll, false);
    second = !!draft.c || !first.length;
    p = E.play(st, p, roll, { c: draft.c, e: draft.e }, both);
    can = !second ? first : draft.e || !both ? [] : E.moves(st, p, roll, true);
  }
  // After Done, your own picks go on your sheet right away, while the others are still choosing. Your latest picks
  // stay outlined until you pick again.
  const sent = held ? hold.entry : !st.over && my.includes(who) && st.rolls[who] && seats[who]?.log?.[st.t];
  if (sent) p = E.play(st, p, st.rolls[who], sent, both);
  // The score moves when Done is tapped, not while choosing.
  const fine = sent && st.roller === who && p.flat().length === st.P[who].flat().length ? E.penalty(st) : 0, missed = id => st.missed[id] + (id === who && fine ? 1 : 0);
  const shown = playing ? st.P[who] : p, gain = sent ? E.score(st, p) - E.score(st, st.P[who]) - fine : 0;
  const latest = sent || (draft.c?.length || draft.e ? draft : seats[who]?.log?.[st.t - 1]), picks = latest ? [latest.c, latest.e] : [];
  $('who').innerHTML = game.order.map(id => `<button data-do="view" data-id="${esc(id)}" aria-pressed="${id === who}" class="${st.waiting.includes(id) ? 'busy' : ''} ${id === st.roller && !st.over ? 'rolls' : ''}"><b>${id === st.roller && !st.over ? ROLLER : ''}${esc(nameOf(id))} ${E.score(st, id === who ? shown : st.P[id], missed(id))}${id === who && gain ? `<em class="moved ${gain < 0 ? 'lost' : ''}" ${age()}>${gain < 0 ? '−' : '+'}${Math.abs(gain)}</em>` : ''}</b>${penalties(st, id, missed(id))}</button>`).join('');
  const out = st.over && st.limit ? game.order.filter(id => st.missed[id] >= st.limit) : [];
  $('say').textContent = out.length ? `${list(out.map(nameOf))} took ${st.limit} penalties` : st.over ? '' : who !== actor && view ? `${nameOf(who)}’s sheet` : my.length > 1 && actor ? `${nameOf(actor)}’s turn` : '';
  $('sheet').className = can.length ? 'choosing' : '';
  $('sheet').innerHTML = st.trails.map((_, k) => trail(st, p, k, can, picks, pts(st, st.P[who], k), pts(st, shown, k))).join('');

  const seen = playing ? roll : st.roller && !st.over && st.rolls[st.roller]; // shared dice stay in view while others choose
  const rk = seen && `${gid}:${st.t}:${st.roller || actor}`, fresh = rk && rk !== rolled; if (fresh) rolled = rk;
  // Only the dice that matter now are large: the white pair and its total, then each color with the numbers it can make.
  const sum = seen && seen[0] + seen[1], step2 = playing && second && both, four = [0, 1, 2, 3];
  const dice = !seen ? '' : `<div id="dice" class="${fresh ? 'roll' : ''}">${step2 && !draft.e
    ? `${die(seen[0], -1, 'small')}${die(seen[1], -1, 'small')}<b>+</b>${four.map(k => `<figure class="${can.some(m => m.k === k) ? '' : 'off'}">${die(seen[2 + k], k)}${[...new Set([seen[0] + seen[2 + k], seen[1] + seen[2 + k]])].sort((a, b) => a - b).join('/')}</figure>`).join('')}`
    : `${die(seen[0], -1)}<b>+</b>${die(seen[1], -1)}<b>=</b><b class="sum">${sum}</b>${playing && both && !second ? four.map(k => die(seen[2 + k], k, 'next')).join('') : ''}`}</div>`;
  const news = st.news.map(x => `${list(x.by.map(nameOf))} closed ${E.COLORS[x.k]}`).join('. ');
  let text = '', from = '', btn = '';
  if (st.over && !game.next && my.length && !isHost()) text = `${hostName()} can start another game`;
  if (st.over) btn = `${game.next ? '<button class="go" data-do="next">Go to the rematch</button>' : my.length && isHost() ? '<button class="go" data-do="again">Play again</button>' : ''}<button data-do="leave">Back to tables</button>`;
  else if (who !== actor && actor) btn = '<button class="go" data-do="view" data-id="">Back to my sheet</button>';
  else if (actor && !roll) {
    text = news;
    btn = `<button class="go" data-do="roll">${my.length > 1 ? 'Roll' : 'Your turn: roll'}</button>`;
  }
  else if (playing) {
    const undo = draft.c ? '<button data-do="undo">Undo</button>' : '', got = draft.c?.length || draft.e;
    const fine = st.roller && both && second && !got ? `<small>−${E.penalty(st)} ${st.missed[who] + 1 === st.limit ? 'and game over' : 'points'}</small>` : ''; // what a roller pays for marking nothing
    if (st.roller && (can.length || !got)) from = st.roller === who && my.length === 1 ? 'You rolled' : `${nameOf(st.roller)} rolled`;
    text = can.length ? !second ? `Tap ${/^(8|11)$/.test(sum) ? 'an' : 'a'} ${sum}` : draft.c?.length ? 'Tap one more' : 'Tap one'
      : got ? `+${E.score(st, p) - E.score(st, st.P[who])}` : draft.c ? 'Skipped' : `No ${sum} open`;
    btn = undo + (second ? `<button class="${fine ? 'bad' : can.length ? '' : 'go'}" data-do="done">${can.length ? 'Skip' : 'Done'}${fine || (can.length ? '<small>no cost</small>' : '')}</button>`
      : `<button data-do="skip">Skip<small>${both ? 'to color dice' : 'no cost'}</small></button>`);
  } else {
    if (sent) { const got = picks.filter(x => x?.length).map(x => st.trails[x[0]][x[1]]); from = got.length ? `You marked ${got.join(' and ')}` : fine ? 'Nothing marked' : 'You skipped'; }
    text = held ? gain ? `${gain < 0 ? '−' : '+'}${Math.abs(gain)} points` : 'No change' : `Waiting for ${st.waiting.length > 3 ? st.waiting.length + ' players' : list(st.waiting.map(nameOf))}${st.roller && !seen ? ' to roll' : ''}`;
  }
  if (!seen && news && !actor && !st.over) text = `${news}. ${text}`;
  const asking = !st.over && !my.length;
  $('tray').className = st.over || asking ? 'plain' : '';
  $('tray').innerHTML = `${DOG}${dice}<div class="row ${playing ? '' : 'wrap'}">${text ? `<p>${from ? `<small>${esc(from)}</small>` : ''}${esc(text)}</p>` : ''}${btn}</div>`
    // Someone back on a new phone, or in a different browser, picks their own name to get their seat.
    + (asking ? `<p>Were you playing? Tap your name.</p><div class="row wrap">${game.order.filter(id => seats[id]).map(id => `<button data-do="claim" data-id="${esc(id)}">I’m ${esc(nameOf(id))}</button>`).join('')}</div>` : '');

  $('end').hidden = !st.over;
  if (st.over) {
    const rows = game.order.map(id => ({ id, p: st.P[id], missed: st.missed[id], rank: E.rank(st, st.P[id], st.missed[id]) })).sort((a, b) => b.rank - a.rank), top = rows.filter(x => x.rank === rows[0].rank);
    $('end').innerHTML = `<h2>${top.length === 1 && my.length === 1 && top[0].id === my[0] ? 'You win!' : `${esc(list(top.map(x => nameOf(x.id))))} ${top.length > 1 ? 'tie!' : 'wins!'}`}</h2><div class="list">${rows.map(({ id, p, missed }) => {
      // The columns, closing numbers and penalties that add up to the score.
      const cols = st.trails.map((_, k) => E.column(st, p[k], k)), off = missed * E.penalty(st), closing = E.score(st, p) - cols.reduce((a, b) => a + b, 0);
      const parts = cols.flatMap((n, k) => n ? [`<b style="background:var(--t${k})">${n}</b>`] : []).concat(closing ? `<b class="closing">${closing} closing</b>` : []).join('<i>+</i>') + (off ? `<i>−</i><b class="off">${off}</b>` : '');
      return `<div class="item"><span>${esc(nameOf(id))}<span class="parts">${parts}</span></span><b class="slab">${E.score(st, p, missed)}</b></div>`;
    }).join('')}</div>`;
  }
  return { st, actor, second };
}
let now = null, hold = null, doneAt = 0;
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

const doing = {
  bot: act(async () => { const b = game.bots || [], name = BOTS.find(n => !b.some(x => x.name === n)) || 'Bot'; await store.game(gid, { bots: [...b, { id: 'bot-' + rid(), name }] }); }),
  unbot: act(async d => store.game(gid, { bots: game.bots.filter(b => b.id !== d.id) })),
  extra: act(async () => store.seat(gid, me + '-' + rid(), seatDoc(`Player ${Object.keys(seats).length + 1}`))),
  unseat: act(async d => store.unseat(gid, d.id)),
  join: act(async () => { $('name').value = $('joinName').value; mem.set('name', $('name').value); await store.seat(gid, me, seatDoc(myName())); }),
  start: act(async () => isHost() && store.game(gid, { open: false, order: [...seated(), ...(game.bots || []).map(b => b.id)].slice(0, MAX) })), // the roll goes around in lobby order
  view: d => { view = d.id || null; paint(); },
  roll: act(async () => { const { st, actor } = now; if (actor && !st.rolls[actor]) await store.patch(gid, actor, { rolls: { [st.t]: E.rollDice(Math.random, st.faces) } }); }),
  stone: (d, el) => {
    const s = [+d.k, +d.i], box = el.getBoundingClientRect();
    if (now.second) draft = { c: draft.c || [], e: s }; else draft = { c: s };
    paint(); cheer(box.left + box.width / 2, box.top);
  },
  skip: () => { draft = { c: [] }; paint(); },
  undo: () => { draft = draft.e && E.moves(now.st, now.st.P[now.actor], now.st.rolls[now.actor], false).length ? { c: draft.c } : {}; paint(); },
  done: act(async () => {
    const { st, actor } = now; if (!actor || !st.rolls[actor]) return;
    const entry = { c: draft.c || [], e: draft.e || [] };
    doneAt = Date.now(); hold = { st, who: actor, entry, gid, until: doneAt + 1900 }; setTimeout(paint, 1920);
    try { await store.patch(gid, actor, { log: { [st.t]: entry } }); } catch (e) { hold = null; throw e; }
  }),
  claim: act(async d => store.patch(gid, d.id, { o: me })),
  again: act(async () => {
    if (!isHost()) return;
    const names = mine().filter(id => game.order.includes(id)).map(nameOf), old = gid, st = store;
    const id = await create(st, game.bots || [], names);
    if (st !== local) await st.game(old, { next: id });
    open(id, st);
  }),
  next: act(async () => { const id = game.next, n = nameOf(mine()[0]), st = store; open(id, st); if (mine().length || n) await st.seat(id, me, seatDoc(n)); }),
  invite: async () => {
    const url = inviteUrl();
    try { if (navigator.share) await navigator.share({ title: 'El Capitan Dice', text: 'Come play with me', url }); else { await navigator.clipboard.writeText(url); note('Invite link copied.'); } }
    catch (e) { if (e?.name !== 'AbortError') note(url, true); }
  },
  code: d => goCode($('code').value),
  leave: () => leave(),
  table: d => open(d.id, net),
};
document.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (b && !b.disabled) doing[b.dataset.do]?.({ ...b.dataset }, b); });
// A name is saved when its box is left, or on Enter.
document.addEventListener('focusout', e => {
  const id = e.target.dataset?.name, name = clean(e.target.value); if (!id || painting || !game?.open) return;
  if (!name) { e.target.value = nameOf(id); return; }
  if (name === nameOf(id)) return;
  (seats[id] ? store.patch(gid, id, { name }) : store.game(gid, { bots: game.bots.map(b => b.id === id ? { ...b, name } : b) })).catch(fail);
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset?.name) e.target.blur(); });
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
    const l = all.filter(g => g.open && E.known(g.seed));
    $('tables').innerHTML = l.map(g => `<div class="item"><span>${esc(clean(g.host) || 'Player')}’s table</span><button data-do="table" data-id="${esc(g.id)}">Open</button></div>`).join('') || '<p>No tables open. Start one and your friends will see it here.</p>';
  }, e => { clearTimeout(late); $('tables').innerHTML = '<p>Shared tables aren’t available right now.</p>'; console.warn(e); });
})();
}
