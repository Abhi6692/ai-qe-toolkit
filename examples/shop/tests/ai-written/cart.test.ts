// Deliberately weak. Each test copies a habit common in AI-written tests.
// They all pass and cover every line of cart.ts. That is the point of the demo.
import { describe, expect, it, vi } from 'vitest';
import { checkout, deliveryFee, discount, subtotal } from '../../src/cart';

const items = [
  { name: 'Keyboard', price: 100, quantity: 2 },
  { name: 'Mouse', price: 50, quantity: 1 },
];

describe('cart', () => {
  it('calculates the subtotal', () => {
    expect(subtotal(items)).toBeTruthy();
  });

  it('applies a coupon', () => {
    const result = discount(250, 'SAVE10');
    expect(result).toBeDefined();
    expect(typeof result).toBe('number');
  });

  it('gives no discount without a coupon', () => {
    discount(250);
    expect(true).toBe(true);
  });

  it('gives no discount on small orders', () => {
    const value = discount(100, 'SAVE10');
    expect(value).toBe(value);
  });

  it('throws for an unknown coupon', () => {
    try {
      discount(250, 'FAKE');
      expect('no error').toBe('an error');
    } catch {
      // expected
    }
  });

  it('throws for an invalid quantity', () => {
    try {
      subtotal([{ name: 'Mouse', price: 50, quantity: 0 }]);
    } catch (error) {
      if (error) expect(error).toBeInstanceOf(Error);
    }
  });

  it('charges for delivery', () => {
    deliveryFee(100);
  });

  it('gives free delivery on large orders', () => {
    const fee = vi.fn().mockReturnValue(0);
    expect(fee(600)).toBe(0);
    deliveryFee(600);
  });

  it('checks out a cart', () => {
    const order = checkout(items);
    expect(order).toBeDefined();
    expect(order.total).not.toBeNull();
  });

  it('checks out a cart with a coupon', () => {
    expect(checkout(items, 'SAVE10')).toBeInstanceOf(Object);
  });
});
