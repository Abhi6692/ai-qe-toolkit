/**
 * Acme Orders API: a made-up service with four planted bugs.
 *   1  quantity 0 and below is accepted, because only the maximum is checked
 *   2  a coupon code longer than 12 characters crashes it
 *   3  GET /orders/{id} leaves createdAt out of the answer
 *   4  DELETE /orders/{id} never checks the login
 * node server.mjs --fixed starts a version without them.
 */
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const PRODUCTS = [
  { id: 'backpack', name: 'Trail Backpack', price: 249900 },
  { id: 'bottle', name: 'Steel Water Bottle', price: 79900 },
  { id: 'jacket', name: 'Rain Jacket', price: 399900 },
  { id: 'lamp', name: 'Camping Lamp', price: 129900 },
];
/** Not a secret: it only opens this demo. */
export const LOGIN = 'Bearer demo-staff-token';

export function createApi({ fixed = false } = {}) {
  const orders = new Map();
  const discounts = { 4: [], 5: [], 6: ['SAVE10'], 7: [], 8: [], 9: [], 10: [], 11: [], 12: [] };

  function problem(b) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return 'Body must be an object';
    const extra = Object.keys(b).find((k) => !['productId', 'quantity', 'email', 'couponCode'].includes(k));
    if (extra) return `Unknown field ${extra}`;
    if (!PRODUCTS.some((p) => p.id === b.productId)) return 'productId is invalid';
    if (!Number.isInteger(b.quantity)) return 'quantity must be an integer';
    if (b.quantity > 10 || (fixed && b.quantity < 1)) return 'quantity must be between 1 and 10'; // Bug 1
    if (typeof b.email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email) || b.email.length > 80) return 'email is invalid';
    const code = b.couponCode;
    if (code !== undefined && (typeof code !== 'string' || !/^[A-Z0-9]{4,}$/.test(code) || (fixed && code.length > 12))) return 'couponCode is invalid'; // Bug 2
    return undefined;
  }

  return createServer(async (req, res) => {
    const send = (status, body) => { res.writeHead(status, body ? { 'content-type': 'application/json' } : {}); res.end(body && JSON.stringify(body)); };
    try {
      const { pathname } = new URL(req.url, 'http://x');
      if (req.method === 'GET' && pathname === '/products') return send(200, PRODUCTS);
      if (req.method === 'POST' && pathname === '/orders') {
        let raw = '', b;
        for await (const chunk of req) raw += chunk;
        try { b = JSON.parse(raw); } catch { return send(400, { error: 'Body must be valid JSON' }); }
        const error = problem(b);
        if (error) return send(400, { error });
        const off = b.couponCode && discounts[b.couponCode.length].includes(b.couponCode) ? 10 : 0;
        const price = PRODUCTS.find((p) => p.id === b.productId).price;
        const order = { id: randomUUID(), productId: b.productId, quantity: b.quantity, email: b.email, total: Math.round((price * b.quantity * (100 - off)) / 100), status: 'placed', createdAt: new Date().toISOString() };
        orders.set(order.id, order);
        return send(201, order);
      }
      const order = orders.get(pathname.match(/^\/orders\/([^/]+)$/)?.[1]);
      if (req.method === 'DELETE' && pathname.startsWith('/orders/') && fixed && req.headers.authorization !== LOGIN) return send(401, { error: 'Please log in' }); // Bug 4
      if (!order) return send(404, { error: 'Not found' });
      if (req.method === 'GET') { const { createdAt, ...rest } = order; return send(200, fixed ? order : rest); } // Bug 3
      if (req.method === 'DELETE') { order.status = 'cancelled'; return send(204); }
      return send(404, { error: 'Not found' });
    } catch (e) {
      return send(500, { error: 'Internal Server Error', detail: e.message });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixed = process.argv.includes('--fixed'), port = Number(process.env.PORT ?? 3000);
  createApi({ fixed }).listen(port, () => console.log(`Orders API (${fixed ? 'fixed' : 'four planted bugs'}) on http://localhost:${port}`));
}
