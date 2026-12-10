// Builds the Excel workbook of all records (orders, items, expenses, daily and monthly summary)
const ExcelJS = require('exceljs');

const pad = n => String(n).padStart(2, '0');
const day = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const time = t => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const methodName = m => m === 'qr' ? 'QR (Fonepay)' : m === 'cash' ? 'Cash' : '';

function sheet(wb, name, cols, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = cols.map(([header, key, width, numFmt]) => ({ header, key, width, style: numFmt ? { numFmt } : {} }));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3D75A' } };
  rows.forEach(r => ws.addRow(r));
  if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  return ws;
}

function build(db) {
  const wb = new ExcelJS.Workbook();
  wb.creator = db.restaurant; wb.created = new Date();
  const orders = db.orders || [], exps = db.expenses || [];
  const RS = '#,##0';

  // Summary by day and by month
  const days = {}, months = {};
  const bump = (key, f, v) => { for (const [bag, k] of [[days, key], [months, key.slice(0, 7)]]) { bag[k] = bag[k] || { orders: 0, sales: 0, qr: 0, cash: 0, unpaid: 0, exp: 0 }; bag[k][f] += v; } };
  orders.forEach(o => {
    const k = day(o.at); bump(k, 'orders', 1); bump(k, 'sales', o.total);
    bump(k, !o.paid ? 'unpaid' : o.method === 'qr' ? 'qr' : 'cash', o.total);
  });
  exps.forEach(e => bump(e.date, 'exp', e.amount));
  const sumCols = (first) => [[first, 'k', 12], ['Orders', 'orders', 9], ['Sales (Rs)', 'sales', 13, RS], ['Paid by QR', 'qr', 13, RS], ['Paid cash', 'cash', 13, RS], ['Unpaid', 'unpaid', 11, RS], ['Expenses (Rs)', 'exp', 14, RS], ['Profit (Rs)', 'profit', 13, RS]];
  const sumRows = bag => Object.keys(bag).sort().reverse().map(k => ({ k, ...bag[k], profit: bag[k].sales - bag[k].exp }));
  sheet(wb, 'Monthly summary', sumCols('Month'), sumRows(months));
  sheet(wb, 'Daily summary', sumCols('Date'), sumRows(days));

  sheet(wb, 'Orders', [['Order #', 'id', 9], ['Date', 'date', 12], ['Time', 'time', 8], ['Customer', 'name', 18], ['Entered by', 'entered', 16], ['Items', 'items', 50], ['Note', 'note', 24], ['Total (Rs)', 'total', 12, RS], ['Status', 'status', 10], ['Paid', 'paid', 7], ['Payment', 'method', 14], ['Cooked by', 'cook', 14], ['Served by', 'server', 14], ['Payment marked by', 'paidBy', 18]],
    [...orders].reverse().map(o => ({ id: o.id, date: day(o.at), time: time(o.at), name: o.name || '', entered: o.enteredBy || (o.source === 'counter' ? '' : 'Customer (QR)'), items: o.lines.map(l => `${l.qty} x ${l.name}${l.note ? ` (${l.note})` : ''}`).join(', '), note: o.note || '', total: o.total, status: o.status, paid: o.paid ? 'Yes' : 'No', method: o.paid ? methodName(o.method) || 'Not recorded' : '', cook: (o.by && (o.by.ready || o.by.cooking)) || '', server: (o.by && o.by.served) || '', paidBy: o.paidBy || '' })));

  sheet(wb, 'Items sold', [['Order #', 'id', 9], ['Date', 'date', 12], ['Customer', 'cust', 18], ['Item', 'name', 34], ['Qty', 'qty', 6], ['Price (Rs)', 'price', 11, RS], ['Line total (Rs)', 'lt', 14, RS]],
    [...orders].reverse().flatMap(o => o.lines.map(l => ({ id: o.id, date: day(o.at), cust: o.name || '', name: l.name, qty: l.qty, price: l.price, lt: l.qty * l.price }))));

  sheet(wb, 'Expenses', [['Date', 'date', 12], ['Description', 'desc', 40], ['Category', 'category', 16], ['Amount (Rs)', 'amount', 13, RS], ['Entered by', 'by', 16]],
    [...exps].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).map(e => ({ ...e, by: e.by || '' })));
  return wb;
}

module.exports = { build };
