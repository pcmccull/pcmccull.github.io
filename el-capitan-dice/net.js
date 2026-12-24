// Connects phones without a server of our own. Everyone at a table holds the whole
// game and passes changes through free public message relays (MQTT over secure
// WebSockets). Messages are encrypted with a key made from the room code, and three
// relays are used side by side so that one being down doesn't stop a game.
{
  const RELAYS = window.EC_RELAYS || ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
  const MAX = 10, WEEK = 7 * 86400, ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const enc = new TextEncoder(), dec = new TextDecoder();
  const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  const keep = { get(k) { try { return localStorage.getItem('ec-' + k); } catch { return null; } }, set(k, v) { try { localStorage.setItem('ec-' + k, v); } catch {} } };
  let secret = keep.get('key'); if (!secret) { secret = hex(crypto.getRandomValues(new Uint8Array(16))); keep.set('key', secret); }
  const me = secret.slice(0, 20), conns = new Map();

  // The game is a set of small entries: key -> [value, counter, writer]. When two phones
  // set the same key, everyone keeps the same one: the first for things that can happen
  // once (a roll, a move, the start), the latest for the rest.
  const ID = '[a-z0-9-]{1,48}', once = k => k === 'g' || k === 'start' || k === 'next' || /\/(at|r\/\d+|l\/\d+)$/.test(k);
  const str = v => typeof v === 'string' && v.length <= 60, pair = v => Array.isArray(v) && (v.length === 0 || (v.length === 2 && v.every(Number.isInteger)));
  const RULES = [
    [/^g$/, v => str(v?.seed) && str(v?.host) && str(v?.by) && Number.isFinite(v?.created)],
    [/^bots$/, v => Array.isArray(v) && v.length < MAX && v.every(b => str(b?.id) && str(b?.name))],
    [/^start$/, v => Array.isArray(v) && v.length > 1 && v.length <= MAX && v.every(str) && new Set(v).size === v.length],
    [/^next$/, v => typeof v === 'string' && valid(v)],
    [RegExp(`^sub/${ID}/\\d{1,3}$`), v => v === 0 || v === 1],
    [RegExp(`^s/${ID}/(o|name)$`), str], [RegExp(`^s/${ID}/at$`), Number.isFinite], [RegExp(`^s/${ID}/gone$`), v => typeof v === 'boolean'],
    [RegExp(`^s/${ID}/r/\\d{1,3}$`), v => Array.isArray(v) && v.length === 6 && v.every(x => Number.isInteger(x) && x > 0 && x < 7)],
    [RegExp(`^s/${ID}/l/\\d{1,3}$`), v => pair(v?.c) && pair(v?.e)],
  ];
  const valid = s => /^[A-HJ-NP-Z2-9]{6}$/.test(s);
  const good = (k, e) => Array.isArray(e) && Number.isInteger(e[1]) && e[1] >= 0 && e[1] < 1e9 && str(e[2]) && RULES.some(([re, ok]) => re.test(k) && ok(e[0]));
  const group = k => k.startsWith('s/') ? 's-' + k.split('/')[1] : 'g';
  const fail = code => Object.assign(new Error(code), { code });

  class Table {
    constructor(code) {
      this.code = code; this.e = new Map(); this.n = 0; this.links = []; this.up = null;
      try { for (const [k, v] of Object.entries(JSON.parse(keep.get('t-' + code)) || {})) this.merge(k, v); } catch {}
      this.ready = this.connect();
    }
    merge(k, e) {
      if (!good(k, e)) return false;
      const old = this.e.get(k);
      this.n = Math.max(this.n, e[1]);
      if (old) {
        const newer = e[1] - old[1] || (e[2] < old[2] ? -1 : e[2] > old[2] ? 1 : 0) || (JSON.stringify(e[0]) > JSON.stringify(old[0]) ? 1 : JSON.stringify(e[0]) < JSON.stringify(old[0]) ? -1 : 0);
        if (once(k) ? newer >= 0 : newer <= 0) return false;
      } else if (this.e.size > 6000) return false;
      this.e.set(k, e); return true;
    }
    put(k, v) { if (once(k) && this.e.has(k)) return; this.merge(k, [v, this.n + 1, me]); }
    text(g) { return JSON.stringify([...this.e].filter(([k]) => group(k) === g).sort(([a], [b]) => a < b ? -1 : 1)); }
    changed() { // tell the screen, remember the game on this phone, pass it on
      if (this.over) return;
      clearTimeout(this.saver); this.saver = setTimeout(() => keep.set('t-' + this.code, JSON.stringify(Object.fromEntries(this.e))), 200);
      const [game, seats] = this.view(); if (game) this.cb?.(game, seats);
    }
    view() {
      const val = k => this.e.get(k)?.[0], g = val('g'); if (!g) return [null, {}];
      const game = { ...g, bots: val('bots') || [], open: !val('start'), order: val('start'), next: val('next'), left: !!val(`s/${g.by}/gone`), sub: {} }, all = {};
      for (const [k, [v]] of this.e) {
        const [a, id, f, t] = k.split('/');
        if (a === 'sub') (game.sub[id] ||= {})[f] = v;
        if (a !== 's') continue;
        const s = all[id] ||= { rolls: {}, log: {} };
        if (f === 'r') s.rolls[t] = v; else if (f === 'l') s.log[t] = v; else s[f] = v;
      }
      return [game, Object.fromEntries(Object.entries(all).filter(([, s]) => s.o && !s.gone))];
    }
    async connect() {
      const base = await crypto.subtle.importKey('raw', enc.encode(this.code), 'PBKDF2', false, ['deriveBits']);
      const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('el-capitan-dice/1'), iterations: 200000 }, base, 384));
      this.key = await crypto.subtle.importKey('raw', bits.slice(16), 'AES-GCM', false, ['encrypt', 'decrypt']);
      this.topic = `elcapitan-dice/1/${hex(bits.slice(0, 16))}/`;
      if (!this.over) this.links = RELAYS.map(url => this.link(url));
    }
    link(url) {
      const c = mqtt.connect(url, { protocolVersion: 5, clean: true, keepalive: 25, reconnectPeriod: 1500, connectTimeout: 9000, queueQoSZero: false, clientId: 'ec' + hex(crypto.getRandomValues(new Uint8Array(9))) });
      const l = { c, got: new Map(), on: false };
      c.on('connect', () => { l.got.clear(); c.subscribe(this.topic + '+', { qos: 1 }, err => {
        if (err) return;
        l.on = true; this.status(); this.flush(l, 700);
        this.look ||= setTimeout(() => { if (!this.e.has('g')) this.cb?.(null, {}); }, 8000); // nobody has heard of this code
      }); });
      c.on('close', () => { l.on = false; this.status(); });
      c.on('error', () => {});
      c.on('message', (topic, raw) => this.hear(l, topic.slice(this.topic.length), raw));
      return l;
    }
    async hear(l, g, raw) {
      if (raw.length > 40000 || raw.length < 29) return;
      let list, text;
      try { text = dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, this.key, raw.slice(12))); list = JSON.parse(text); } catch { return; }
      if (!Array.isArray(list)) return;
      l.got.set(g, text);
      let news = false;
      for (const x of list) if (Array.isArray(x) && typeof x[0] === 'string' && group(x[0]) === g && this.merge(x[0], x[1])) news = true;
      if (news) { this.changed(); this.links.forEach(o => this.flush(o, 300 + Math.random() * 900)); }
      else if (text !== this.text(g)) this.flush(l, 300 + Math.random() * 900); // that relay is missing something we know
    }
    flush(l, wait = 0) { // send each relay only the parts it doesn't have yet
      const due = Date.now() + wait;
      if (l.timer && l.due <= due) return;
      clearTimeout(l.timer); l.due = due;
      l.timer = setTimeout(async () => {
        l.timer = null; if (!l.on || this.over) return;
        for (const g of new Set([...this.e.keys()].map(group))) {
          const text = this.text(g); if (l.got.get(g) === text) continue;
          l.got.set(g, text);
          const iv = crypto.getRandomValues(new Uint8Array(12)), body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(text)));
          const out = new Uint8Array(12 + body.length); out.set(iv); out.set(body, 12);
          if (l.on) l.c.publish(this.topic + g, mqtt.Buffer ? mqtt.Buffer.from(out) : out, { qos: 1, retain: true, properties: { messageExpiryInterval: WEEK } }, err => { if (err) l.got.delete(g); });
        }
      }, wait);
    }
    status() {
      const up = this.links.some(l => l.on);
      clearTimeout(this.quiet);
      if (up !== this.up) this.quiet = setTimeout(() => { if (!this.over && this.cb) { this.up = up; window.WebNet.onStatus?.(up); } }, up ? 0 : 4000);
    }
    edit(f) { f(this); this.changed(); this.links.forEach(l => this.flush(l)); }
    wake() { for (const l of this.links) if (l.c.connected) l.c.stream?.destroy(); else l.c.reconnect(); }
    close() { this.over = true; clearTimeout(this.look); for (const l of this.links) l.c.end(true); }
  }
  const at = code => conns.get(code) || conns.set(code, new Table(code)).get(code);
  let slept = 0; // phones cut connections quietly while asleep
  document.addEventListener('visibilitychange', () => { if (document.hidden) slept = Date.now(); else if (slept && Date.now() - slept > 15000) conns.forEach(t => t.wake()); });
  addEventListener('online', () => conns.forEach(t => t.wake()));

  const seatIn = (t, pid, v) => { t.put(`s/${pid}/at`, v.at); t.put(`s/${pid}/o`, me); t.put(`s/${pid}/name`, v.name); t.put(`s/${pid}/gone`, false); };
  window.WebNet = {
    valid, account: async () => me,
    code: () => [...crypto.getRandomValues(new Uint8Array(6))].map(x => ABC[x % 32]).join(''),
    qr(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 16, scalable: true }); },
    watch(code, cb) { const t = at(code); t.cb = cb; t.up = null; t.status(); setTimeout(() => t.changed()); return () => { t.cb = null; setTimeout(() => { if (!t.cb) { t.close(); conns.delete(code); } }, 2500); }; },
    async create(code, v) { at(code).edit(t => { t.put('g', { created: v.created, by: me, host: v.host, seed: v.seed }); t.put('bots', v.bots); }); },
    async game(code, v) {
      at(code).edit(t => {
        if (v.bots) t.put('bots', v.bots);
        if (v.open === false) t.put('start', v.order);
        if (v.next) t.put('next', v.next);
        for (const [pid, o] of Object.entries(v.sub || {})) for (const [n, on] of Object.entries(o)) t.put(`sub/${pid}/${n}`, on ? 1 : 0);
      });
    },
    async seat(code, pid, v) {
      const t = at(code), [game, seats] = t.view();
      if (game && !seats[pid]) { if (!game.open) throw fail('started'); if (Object.keys(seats).length + game.bots.length >= MAX) throw fail('full'); }
      t.edit(() => seatIn(t, pid, v));
    },
    async patch(code, pid, v) {
      at(code).edit(t => {
        if (v.o) t.put(`s/${pid}/o`, v.o);
        if (v.name) t.put(`s/${pid}/name`, v.name);
        for (const [n, r] of Object.entries(v.rolls || {})) t.put(`s/${pid}/r/${n}`, r);
        for (const [n, l] of Object.entries(v.log || {})) t.put(`s/${pid}/l/${n}`, l);
      });
    },
    async unseat(code, pid) { at(code).edit(t => t.put(`s/${pid}/gone`, true)); },
  };
}
