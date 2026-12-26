// The same ten scenarios after acting on the reviewer's findings.
import { describe, expect, it } from 'vitest';
import { checkout, deliveryFee, discount, subtotal } from '../../src/cart';

const items = [
  { name: 'Keyboard', price: 100, quantity: 2 },
  { name: 'Mouse', price: 50, quantity: 1 },
];

describe('cart', () => {
  it('calculates the subtotal', () => {
    expect(subtotal(items)).toBe(250);
  });

  it('applies a coupon from a subtotal of 200', () => {
    expect(discount(200, 'SAVE10')).toBe(20);
    expect(discount(400, 'SAVE25')).toBe(100);
  });

  it('gives no discount without a coupon', () => {
    expect(discount(250)).toBe(0);
  });

  it('gives no discount below 200', () => {
    expect(discount(199.99, 'SAVE10')).toBe(0);
  });

  it('throws for an unknown coupon', () => {
    expect(() => discount(250, 'FAKE')).toThrow('Unknown coupon');
  });

  it('throws for an invalid quantity', () => {
    expect(() => subtotal([{ name: 'Mouse', price: 50, quantity: 0 }])).toThrow('Invalid quantity for Mouse');
  });

  it('charges 40 for delivery below 500, but not for an empty cart', () => {
    expect(deliveryFee(499.99)).toBe(40);
    expect(deliveryFee(0)).toBe(0);
  });

  it('gives free delivery from 500', () => {
    expect(deliveryFee(500)).toBe(0);
  });

  it('checks out a cart', () => {
    expect(checkout(items)).toEqual({ subtotal: 250, discount: 0, delivery: 40, total: 290 });
  });

  it('checks out a cart with a coupon', () => {
    expect(checkout(items, 'SAVE10')).toEqual({ subtotal: 250, discount: 25, delivery: 40, total: 265 });
  });
});
