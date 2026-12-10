// QR ordering system (customer, kitchen, owner) - Express + Socket.io, data kept in data.json or Postgres (see store.js)
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const records = require('./records');
const store = require('./store');

const PORT = process.env.PORT || 3000;
const OWNER_PIN = process.env.OWNER_PIN || '1234';
const KITCHEN_PIN = process.env.KITCHEN_PIN || '2580';
// DATA_DIR lets a host (e.g. Render with a persistent disk) keep data outside the code folder
const DATA_DIR = process.env.DATA_DIR || __dirname;
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DATA = path.join(DATA_DIR, 'data.json');

const defaults = {
  restaurant: 'The Breakroom',
  tables: 10,
  menu: require('./breakroom-menu.json'),
  orders: [],
  calls: [],
  nextOrder: 1,
  nextCall: 1
};
// The Breakroom's Fonepay merchant QR (decoded from the printed standee)
const FONEPAY_QR = '00020101021126350011fonepay.com071622224100218645325204701153035245802NP5914THE BREAK ROOM6012Kathmandu MP6211070722476966304a88e';

let db = null;
function prepare(loaded) {
db = loaded || structuredClone(defaults);
if (!db.payQr) db.payQr = FONEPAY_QR;
// Replace the old sample menu (My Restaurant, Dal Bhat, Thukpa...) and its test orders with the Breakroom menu
if (db.restaurant === 'My Restaurant' && db.menu.some(m => m.name === 'Dal Bhat Set')) {
  Object.assign(db, { restaurant: 'The Breakroom', menu: structuredClone(defaults.menu), orders: [], calls: [], nextOrder: 1, nextCall: 1 });
}
if (!db.expenses) { db.expenses = []; db.nextExpense = 1; }
// Customers are now identified by name (plus a private id per phone) instead of a table number.
// Older table orders and requests get a guest id from their table so open bills still group together.
for (const x of [...db.orders, ...db.calls]) if (!x.guest) { x.guest = 't' + (x.table || 0); if (!x.name) x.name = 'Table ' + (x.table || '?'); }
// Fill in prices that were missing in data.json once breakroom-menu.json has them
for (const seed of defaults.menu) {
  const m = db.menu.find(x => x.id === seed.id && x.name === seed.name);
  if (m && !m.price && seed.price) { m.price = seed.price; m.available = true; }
}
}
const RECORDS = path.join(DATA_DIR, 'records.xlsx');
// records.xlsx is rewritten a few seconds after each change. If it is open in Excel, Windows locks it, so try again every minute.
let recTimer = null;
const writeRecords = () => {
  clearTimeout(recTimer);
  recTimer = setTimeout(async () => {
    try { await records.build(db).xlsx.writeFile(RECORDS); }
    catch (e) { console.log('records.xlsx is open in Excel or locked; will try again in 1 minute.'); recTimer = setTimeout(writeRecords, 60000); }
  }, 3000);
};
const save = () => { store.save(db, DATA); writeRecords(); };

const app = express();
app.set('trust proxy', true);
const server = http.createServer(app);
const io = new Server(server);
app.use(express.json({ limit: '3mb' }));
// Clean addresses: /menu, /kitchen, /owner. Old .html links still work by redirecting.
app.use((req, res, next) => {
  const m = /^\/(menu|kitchen|owner|waiter|index)\.html$/.exec(req.path);
  // Only the owner screen is left: staff take every order at the counter. Old menu/kitchen links go there.
  if (['/owner', '/kitchen', '/menu', '/waiter', '/the-break-room', '/the break room', '/thebreakroom'].includes(decodeURIComponent(req.path).toLowerCase().replace(/\/$/, '') || '/x')) return res.redirect(301, '/');
  if (req.method !== 'GET' || !m) return next();
  const q = req.url.slice(req.path.length);
  res.redirect(301, '/' + q);
});
// The owner screen is the whole app, shown at the main address
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'owner.html')));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// Address phones use to reach this PC: PUBLIC_URL if set, else this PC's Wi-Fi/LAN IP
const lanIp = () => {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
    (list || []).filter(a => a.family === 'IPv4' && !a.internal).map(a => ({ name, ip: a.address })));
  const virtual = /vethernet|virtualbox|vmware|wsl|hyper-v|docker|loopback/i;
  const real = all.filter(a => !virtual.test(a.name));
  const pick = real.find(a => a.ip.startsWith('192.168.')) || real.find(a => a.ip.startsWith('10.')) || real[0] || all[0];
  return pick ? pick.ip : 'localhost';
};
const publicBase = req => {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const host = req.get('host') || '';
  return /^(localhost|127\.)/.test(host) ? `http://${lanIp()}:${PORT}` : `${req.protocol}://${host}`;
};
const who = req => { try { return decodeURIComponent(req.get('x-staff') || '').trim().slice(0, 40); } catch (e) { return ''; } };
// Each phone keeps a random guest id, so two customers with the same name are still kept apart
const validGuest = g => typeof g === 'string' && /^[a-z0-9]{6,24}$/i.test(g);
const cleanName = n => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 40);
const needPin = (req, res, next) =>
  req.get('x-pin') === OWNER_PIN ? next() : res.status(401).json({ error: 'Wrong PIN' });
const needStaff = (req, res, next) =>
  [KITCHEN_PIN, OWNER_PIN].includes(req.get('x-pin')) ? next() : res.status(401).json({ error: 'Wrong PIN' });
// Staff sockets (kitchen/owner) join the 'staff' room with a PIN; customers only get a 'tick' to refresh their own orders
io.on('connection', sock => {
  const pin = sock.handshake.auth && sock.handshake.auth.pin;
  if (pin === KITCHEN_PIN || pin === OWNER_PIN) sock.join('staff');
});
const broadcast = () => { io.to('staff').emit('state', { orders: db.orders, calls: db.calls }); io.emit('tick'); };

// Public
app.get('/healthz', (req, res) => res.send('ok'));

app.get('/api/info', (req, res) =>
  res.json({ restaurant: db.restaurant, menu: db.menu.filter(m => m.available) }));

app.post('/api/order', (req, res) => {
  const guest = req.body.guest, name = cleanName(req.body.name);
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!validGuest(guest)) return res.status(400).json({ error: 'Please reload the page' });
  if (!name) return res.status(400).json({ error: 'Please enter your name' });
  const lines = items.map(i => {
    const m = db.menu.find(x => x.id === Number(i.id) && x.available);
    const qty = Math.min(Math.max(parseInt(i.qty) || 0, 0), 50);
    const note = String(i.note || '').trim().slice(0, 100);
    return m && qty ? { id: m.id, name: m.name, price: m.price, qty, ...(note && { note }) } : null;
  }).filter(Boolean);
  if (!lines.length) return res.status(400).json({ error: 'Cart is empty' });
  const note = String(req.body.note || '').trim().slice(0, 200);
  const order = {
    id: db.nextOrder++, guest, name, lines, note,
    total: lines.reduce((s, l) => s + l.price * l.qty, 0),
    status: 'new', paid: false, at: Date.now()
  };
  db.orders.push(order); save(); broadcast();
  io.to('staff').emit('alert', { kind: 'order', text: `New order #${order.id} from ${name}` });
  res.json(order);
});

app.post('/api/call', (req, res) => {
  const guest = req.body.guest, name = cleanName(req.body.name);
  const kind = ['waiter', 'water', 'bill'].includes(req.body.kind) ? req.body.kind : 'waiter';
  if (!validGuest(guest) || !name) return res.status(400).json({ error: 'Please enter your name' });
  const method = kind === 'bill' ? (req.body.method === 'qr' ? 'qr' : 'cash') : undefined;
  const open = db.calls.find(c => c.guest === guest && c.kind === kind && !c.done);
  if (open) {
    if (method && open.method !== method) { open.method = method; save(); broadcast(); }
    return res.json({ ok: true, duplicate: true });
  }
  const call = { id: db.nextCall++, guest, name, kind, method, done: false, at: Date.now() };
  db.calls.push(call); save(); broadcast();
  io.to('staff').emit('alert', { kind, text: `${name}: ${kind}${method ? ' (' + method + ')' : ''}` });
  res.json(call);
});

app.get('/api/guest/:g', (req, res) => {
  const g = req.params.g;
  res.json(validGuest(g) ? db.orders.filter(o => o.guest === g && !o.paid) : []);
});

// Kitchen (kitchen PIN or owner PIN)
app.get('/api/state', needStaff, (req, res) => res.json({ orders: db.orders, calls: db.calls }));

app.post('/api/order/:id/status', needStaff, (req, res) => {
  const o = db.orders.find(x => x.id === Number(req.params.id));
  const s = req.body.status;
  if (!o || !['new', 'cooking', 'ready', 'served'].includes(s)) return res.status(400).end();
  o.status = s; o.by = o.by || {}; o.by[s] = who(req) || o.by[s]; save(); broadcast();
  if (s === 'ready') io.to('staff').emit('alert', { kind: 'ready', text: `Order #${o.id} for ${o.name} is ready` });
  res.json(o);
});

app.post('/api/call/:id/done', needStaff, (req, res) => {
  const c = db.calls.find(x => x.id === Number(req.params.id));
  if (!c) return res.status(404).end();
  c.done = true; c.doneBy = who(req); save(); broadcast(); res.json(c);
});

// Owner
app.get('/api/owner', needPin, (req, res) => res.json({ ...db, payImage: undefined, publicUrl: publicBase(req) }));
// Archive: remove paid orders, finished requests and expenses dated before the chosen month (the owner downloads Excel first)
app.post('/api/owner/archive', needPin, (req, res) => {
  const before = String(req.body.before || '');
  if (!/^\d{4}-\d{2}$/.test(before)) return res.status(400).json({ error: 'Pick a month' });
  const [y, m] = before.split('-').map(Number);
  const cutoff = new Date(y, m - 1, 1).getTime();
  const n0 = db.orders.length, e0 = db.expenses.length;
  db.orders = db.orders.filter(o => !(o.paid && o.at < cutoff));
  db.calls = db.calls.filter(c => !(c.done && c.at < cutoff));
  db.expenses = db.expenses.filter(e => e.date >= before + '-01');
  save(); broadcast();
  res.json({ orders: n0 - db.orders.length, expenses: e0 - db.expenses.length });
});
// Start fresh: remove every order, request and expense (menu, tables, settings and payment QR stay)
app.post('/api/owner/reset', needPin, (req, res) => {
  if (req.body.confirm !== 'CLEAR') return res.status(400).json({ error: 'Type CLEAR to confirm' });
  const n = { orders: db.orders.length, calls: db.calls.length, expenses: db.expenses.length };
  Object.assign(db, { orders: [], calls: [], expenses: [], nextOrder: 1, nextCall: 1, nextExpense: 1 });
  save(); broadcast();
  console.log(`All records cleared by ${who(req) || 'owner'}`);
  res.json(n);
});
app.get('/api/owner/storage', needPin, async (req, res) => {
  try { res.json({ mb: await store.sizeMB(), limitMb: Number(process.env.DB_LIMIT_MB) || 512 }); } catch (e) { res.json({ mb: null }); }
});

app.post('/api/owner/settings', needPin, (req, res) => {
  if (req.body.restaurant) db.restaurant = String(req.body.restaurant).slice(0, 60);
  save(); res.json({ ok: true });
});

app.post('/api/owner/menu', needPin, (req, res) => {
  const { id, name, price, category, available } = req.body;
  if (id) {
    const m = db.menu.find(x => x.id === Number(id));
    if (!m) return res.status(404).end();
    if (name !== undefined) m.name = String(name).slice(0, 60);
    if (price !== undefined) m.price = Math.max(0, Number(price) || 0);
    if (category !== undefined) m.category = String(category).slice(0, 30);
    if (available !== undefined) m.available = !!available;
  } else {
    if (!name) return res.status(400).json({ error: 'Name needed' });
    db.menu.push({
      id: Math.max(0, ...db.menu.map(m => m.id)) + 1,
      name: String(name).slice(0, 60), price: Math.max(0, Number(price) || 0),
      category: String(category || 'Other').slice(0, 30), available: true
    });
  }
  save(); res.json(db.menu);
});

const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d);
app.post('/api/owner/expense', needPin, (req, res) => {
  const amount = Math.round(Number(req.body.amount) * 100) / 100;
  const desc = String(req.body.desc || '').trim().slice(0, 100);
  if (!isDate(req.body.date) || !(amount > 0) || !desc) return res.status(400).json({ error: 'Date, description and an amount above 0 are needed' });
  db.expenses.push({ id: db.nextExpense++, date: req.body.date, desc, category: String(req.body.category || 'Other').trim().slice(0, 30) || 'Other', amount, by: who(req), at: Date.now() });
  save(); res.json({ ok: true });
});
app.delete('/api/owner/expense/:id', needPin, (req, res) => {
  db.expenses = db.expenses.filter(e => e.id !== Number(req.params.id));
  save(); res.json({ ok: true });
});

app.delete('/api/owner/menu/:id', needPin, (req, res) => {
  db.menu = db.menu.filter(m => m.id !== Number(req.params.id));
  save(); res.json(db.menu);
});

// Counter order: the owner picks items for a customer by name; it can be paid straight away or left as an open bill
app.post('/api/owner/order', needPin, (req, res) => {
  const name = cleanName(req.body.name);
  if (!name) return res.status(400).json({ error: 'Enter the customer name' });
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  const lines = items.map(i => {
    const m = db.menu.find(x => x.id === Number(i.id));
    const qty = Math.min(Math.max(parseInt(i.qty) || 0, 0), 50);
    const note = String(i.note || '').trim().slice(0, 100);
    return m && qty ? { id: m.id, name: m.name, price: m.price, qty, ...(note && { note }) } : null;
  }).filter(Boolean);
  if (!lines.length) return res.status(400).json({ error: 'Pick at least one item' });
  // Same name with an open counter bill: add to that bill, otherwise start a new one
  const openBill = db.orders.find(o => !o.paid && o.source === 'counter' && o.name.toLowerCase() === name.toLowerCase());
  const guest = openBill ? openBill.guest : 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const by = who(req);
  const order = {
    id: db.nextOrder++, guest, name, lines, note: String(req.body.note || '').trim().slice(0, 200),
    total: lines.reduce((s, l) => s + l.price * l.qty, 0),
    status: 'served', source: 'counter', enteredBy: by, paid: false, at: Date.now()
  };
  db.orders.push(order);
  const pay = req.body.pay;
  if (pay === 'qr' || pay === 'cash')
    db.orders.forEach(o => { if (o.guest === guest && !o.paid) { o.paid = true; o.method = pay; o.paidAt = Date.now(); o.paidBy = by; } });
  save(); broadcast();
  res.json(order);
});

app.post('/api/owner/pay/:guest', needPin, (req, res) => {
  const t = req.params.guest;
  const method = ['qr', 'cash'].includes(req.body.method) ? req.body.method : 'cash';
  db.orders.forEach(o => { if (o.guest === t && !o.paid) { o.paid = true; o.method = method; o.paidAt = Date.now(); o.paidBy = who(req); } });
  db.calls.forEach(c => { if (c.guest === t && c.kind === 'bill') c.done = true; });
  save(); broadcast(); res.json({ ok: true });
});

// Payment QR shown to customers who choose QR: the owner's uploaded image, or the Fonepay QR redrawn cleanly
app.get('/payqr.png', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(db.payImage || '');
  if (m) return res.type(m[1]).send(Buffer.from(m[3], 'base64'));
  res.type('png').send(await QRCode.toBuffer(db.payQr, { width: 600, margin: 2, errorCorrectionLevel: 'M' }));
});

app.get('/api/owner/export.xlsx', needPin, async (req, res) => {
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="breakroom-records.xlsx"`);
  await records.build(db).xlsx.write(res); res.end();
});

app.post('/api/owner/payqr', needPin, (req, res) => {
  const img = req.body.image;
  if (img === null) delete db.payImage;
  else if (typeof img === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(img) && img.length < 3e6) db.payImage = img;
  else return res.status(400).json({ error: 'Use a PNG or JPG image' });
  save(); res.json({ ok: true });
});

// One QR code for the whole cafe. Old per-table QR links still give the same code.
app.get(['/qr.png', '/qr/:t.png'], async (req, res) => {
  const url = `${publicBase(req)}/menu`;
  res.type('png').send(await QRCode.toBuffer(url, { width: 400, margin: 2 }));
});

store.load(DATA).then(loaded => {
prepare(loaded); save();
server.listen(PORT, () => {
  console.log(`QR ordering running on http://localhost:${PORT}`);
  console.log(`Phones and QR codes use http://${lanIp()}:${PORT}`);
  console.log(`Owner PIN set: ${OWNER_PIN === '1234' ? 'no (default 1234)' : 'yes'}`);
  // On Render's free plan the app sleeps after 15 idle minutes. Visiting itself every 10 minutes keeps it awake.
  const self = process.env.RENDER_EXTERNAL_URL;
  if (self) setInterval(() => fetch(self + '/healthz').catch(() => {}), 10 * 60 * 1000);
});
}).catch(e => { console.error('Could not load data:', e.message); process.exit(1); });
