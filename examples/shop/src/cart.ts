export interface Item {
  name: string;
  price: number;
  quantity: number;
}

const COUPONS: Record<string, number> = { SAVE10: 10, SAVE25: 25 };

export function subtotal(items: Item[]): number {
  return items.reduce((sum, item) => {
    if (item.quantity < 1) throw new Error(`Invalid quantity for ${item.name}`);
    return sum + item.price * item.quantity;
  }, 0);
}

/** Coupons need a subtotal of at least 200. */
export function discount(amount: number, code?: string): number {
  if (!code) return 0;
  const percent = COUPONS[code];
  if (percent === undefined) throw new Error('Unknown coupon');
  if (amount < 200) return 0;
  return (amount * percent) / 100;
}

/** Free delivery from 500. An empty cart ships nothing. */
export function deliveryFee(amount: number): number {
  if (amount === 0 || amount >= 500) return 0;
  return 40;
}

export function checkout(items: Item[], code?: string): { subtotal: number; discount: number; delivery: number; total: number } {
  const sub = subtotal(items);
  const off = discount(sub, code);
  const delivery = deliveryFee(sub - off);
  return { subtotal: sub, discount: off, delivery, total: sub - off + delivery };
}
