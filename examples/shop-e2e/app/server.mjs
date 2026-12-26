// A tiny shop with three planted bugs. Nothing here is real, including the login.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('./index.html', import.meta.url));
const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const data = body ? JSON.parse(body) : {};
    if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(page);
    if (req.url === '/api/login') return json(res, 200, { token: 'demo-session-token-123456', name: 'Asha' });
    if (req.url === '/api/coupon') {
      // Bug 1: SAVE10 takes ₹10 off instead of 10%.
      return data.code === 'SAVE10' ? json(res, 200, { discount: 10 }) : json(res, 404, { error: 'Unknown coupon' });
    }
    if (req.url === '/api/orders') {
      // Bug 2: a pincode starting with 0 crashes the order service.
      if (String(data.pincode).startsWith('0')) return json(res, 500, { error: 'Cannot read properties of undefined (reading "zone")' });
      return json(res, 201, { orderId: 'A1001' });
    }
    json(res, 404, { error: 'Not found' });
  });
}).listen(Number(process.env.PORT ?? 4310));
