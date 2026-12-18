// مافيا أونلاين - سيرفر بدون أي مكتبات خارجية (Node 18+)
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 3000;
const rooms = new Map();
const rid = () => Math.random().toString(36).slice(2, 10);
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function newRoom() {
  let code;
  do { code = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.random() * 24 | 0]).join(''); } while (rooms.has(code));
  const r = { code, host: null, players: new Map(), phase: 'lobby', round: 0, log: [], chat: [], acts: {}, votes: {}, invest: null, winner: null, clients: new Set(), t: Date.now() };
  rooms.set(code, r);
  return r;
}
function addPlayer(r, name) {
  const id = rid();
  r.players.set(id, { id, name: String(name).trim().slice(0, 16) || 'لاعب', alive: true, role: null, on: 0 });
  if (!r.host) r.host = id;
  return id;
}
const list = r => [...r.players.values()];
const alive = r => list(r).filter(p => p.alive);
const needNight = r => alive(r).filter(p => p.role && p.role !== 'villager');

function canSee(m, me, over) {
  if (m.ch === 'all') return true;
  if (m.ch === 'mafia') return over || me.role === 'mafia';
  if (m.ch === 'dead') return over || !me.alive;
  return false;
}
function view(r, pid) {
  const me = r.players.get(pid), over = r.phase === 'over';
  let prog = null;
  if (r.phase === 'night') { const n = needNight(r); prog = { done: n.filter(p => r.acts[p.id]).length, total: n.length }; }
  if (r.phase === 'day') { const a = alive(r); prog = { done: a.filter(p => r.votes[p.id]).length, total: a.length }; }
  const inv = r.invest && r.invest.by === pid ? { name: r.players.get(r.invest.t).name, mafia: r.invest.mafia } : null;
  return {
    code: r.code, phase: r.phase, round: r.round, host: r.host, winner: r.winner, log: r.log, prog,
    players: list(r).map(p => ({ id: p.id, name: p.name, alive: p.alive, on: p.on > 0, role: (over || p.id === pid) ? p.role : null })),
    you: {
      id: pid, role: me.role, alive: me.alive,
      mates: me.role === 'mafia' ? list(r).filter(p => p.role === 'mafia' && p.id !== pid).map(p => p.name) : [],
      pick: r.phase === 'night' ? r.acts[pid] : r.phase === 'day' ? r.votes[pid] : null
    },
    invest: inv,
    chat: r.chat.filter(m => canSee(m, me, over))
  };
}
function push(r) {
  for (const c of r.clients) { try { c.res.write('data: ' + JSON.stringify(view(r, c.pid)) + '\n\n'); } catch (e) {} }
  r.t = Date.now();
}
function winner(r) {
  const a = alive(r), m = a.filter(p => p.role === 'mafia').length;
  return m === 0 ? 'town' : (m >= a.length - m ? 'mafia' : null);
}

function start(r) {
  const ps = shuffle(list(r)), n = ps.length, mc = n >= 8 ? 2 : 1;
  ps.forEach((p, i) => { p.alive = true; p.role = i < mc ? 'mafia' : i === mc ? 'doctor' : (i === mc + 1 && n >= 6) ? 'detective' : 'villager'; });
  Object.assign(r, { phase: 'night', round: 1, acts: {}, votes: {}, invest: null, winner: null, log: [] });
}

function step(r, force) {
  if (r.phase === 'night') {
    const need = needNight(r);
    if (!force && !need.every(p => r.acts[p.id])) return;
    const mc = {};
    alive(r).filter(p => p.role === 'mafia' && r.acts[p.id]).forEach(p => { const t = r.acts[p.id]; mc[t] = (mc[t] || 0) + 1; });
    const kill = Object.keys(mc).sort((a, b) => mc[b] - mc[a])[0];
    const doc = alive(r).find(p => p.role === 'doctor'), saved = doc && r.acts[doc.id];
    let line;
    if (kill && kill !== saved) { r.players.get(kill).alive = false; line = '🌙 الليلة قُتل ' + r.players.get(kill).name + '.'; }
    else line = '🌙 مرت الليلة بسلام، ما أحد مات.';
    const det = alive(r).find(p => p.role === 'detective');
    r.invest = det && r.acts[det.id] ? { by: det.id, t: r.acts[det.id], mafia: r.players.get(r.acts[det.id]).role === 'mafia' } : null;
    r.log.push(line); r.acts = {}; r.votes = {};
    r.winner = winner(r); r.phase = r.winner ? 'over' : 'day';
  } else if (r.phase === 'day') {
    const a = alive(r);
    if (!force && !a.every(p => r.votes[p.id])) return;
    const c = {};
    a.forEach(p => { const t = r.votes[p.id]; if (t) c[t] = (c[t] || 0) + 1; });
    const top = Object.keys(c).sort((x, y) => c[y] - c[x]);
    let line;
    if (top.length && (top.length === 1 || c[top[0]] > c[top[1]])) {
      const v = r.players.get(top[0]); v.alive = false;
      line = '🗳️ تم إقصاء ' + v.name + ' وكان ' + ({ mafia: 'مافيا', doctor: 'طبيب', detective: 'محقق', villager: 'مواطن' })[v.role] + '.';
    } else line = '🗳️ تعادلت الأصوات، ما أحد انطرد.';
    r.log.push(line); r.votes = {}; r.acts = {}; r.invest = null;
    r.winner = winner(r);
    if (r.winner) r.phase = 'over'; else { r.phase = 'night'; r.round++; }
  }
}

function act(r, pid, b) {
  const me = r.players.get(pid), tgt = r.players.get(b.target);
  switch (b.type) {
    case 'start':
      if (pid !== r.host || r.phase !== 'lobby' || r.players.size < 4) return 'لا يمكن البدء';
      start(r); break;
    case 'night':
      if (r.phase !== 'night' || !me.alive || !tgt || !tgt.alive) return 'غير مسموح';
      if (!['mafia', 'doctor', 'detective'].includes(me.role)) return 'غير مسموح';
      if (me.role === 'mafia' && tgt.role === 'mafia') return 'ما تقتل زميلك';
      if (me.role === 'detective' && tgt.id === pid) return 'اختر غيرك';
      r.acts[pid] = tgt.id; step(r); break;
    case 'vote':
      if (r.phase !== 'day' || !me.alive || !tgt || !tgt.alive || tgt.id === pid) return 'غير مسموح';
      r.votes[pid] = tgt.id; step(r); break;
    case 'force':
      if (pid !== r.host) return 'للمضيف فقط';
      step(r, true); break;
    case 'restart':
      if (pid !== r.host || r.phase !== 'over') return 'غير مسموح';
      list(r).forEach(p => { p.alive = true; p.role = null; });
      Object.assign(r, { phase: 'lobby', round: 0, acts: {}, votes: {}, invest: null, winner: null, log: [], chat: [] }); break;
    case 'chat': {
      const text = String(b.text || '').trim().slice(0, 200);
      if (!text) return 'فارغ';
      let ch;
      if (r.phase === 'night') { if (me.alive && me.role === 'mafia') ch = 'mafia'; else return 'الليل: المافيا فقط'; }
      else ch = (r.phase === 'day' && !me.alive) ? 'dead' : 'all';
      r.chat.push({ from: me.name, text, ch, t: Date.now() });
      if (r.chat.length > 150) r.chat.shift();
      break;
    }
    default: return 'أمر غير معروف';
  }
  push(r);
  return null;
}

const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = req => new Promise(ok => { let s = ''; req.on('data', d => { s += d; if (s.length > 4000) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { ok({}); } }); });

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'GET' && u.pathname === '/api/events') {
    const r = rooms.get((u.searchParams.get('code') || '').toUpperCase()), pid = u.searchParams.get('pid');
    if (!r || !r.players.has(pid)) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const c = { pid, res }; r.clients.add(c);
    const p = r.players.get(pid); p.on++;
    res.write('retry: 2000\n\n'); push(r);
    const hb = setInterval(() => res.write(':\n\n'), 20000);
    req.on('close', () => {
      clearInterval(hb); r.clients.delete(c); p.on--;
      if (r.host === pid && p.on <= 0) { const n = list(r).find(x => x.on > 0); if (n) r.host = n.id; }
      push(r);
    });
    return;
  }
  if (req.method === 'POST' && u.pathname.startsWith('/api/')) {
    const b = await body(req);
    if (u.pathname === '/api/create') { const r = newRoom(), pid = addPlayer(r, b.name); push(r); return json(res, 200, { code: r.code, pid }); }
    const r = rooms.get(String(b.code || '').toUpperCase());
    if (!r) return json(res, 404, { error: 'ما لقيت الغرفة' });
    if (u.pathname === '/api/join') {
      if (b.pid && r.players.has(b.pid)) return json(res, 200, { code: r.code, pid: b.pid });
      if (r.phase !== 'lobby') return json(res, 400, { error: 'اللعبة بدأت' });
      if (r.players.size >= 15) return json(res, 400, { error: 'الغرفة ممتلئة' });
      const pid = addPlayer(r, b.name); push(r); return json(res, 200, { code: r.code, pid });
    }
    if (u.pathname === '/api/action') {
      if (!r.players.has(b.pid)) return json(res, 403, { error: 'غير مسجل' });
      const e = act(r, b.pid, b); return e ? json(res, 400, { error: e }) : json(res, 200, { ok: true });
    }
    return json(res, 404, {});
  }
  const f = path.join(__dirname, 'index.html');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); fs.createReadStream(f).pipe(res);
}).listen(PORT, () => console.log('Mafia on :' + PORT));

setInterval(() => { for (const [k, r] of rooms) if (Date.now() - r.t > 6 * 3600e3 && !r.clients.size) rooms.delete(k); }, 600e3);
