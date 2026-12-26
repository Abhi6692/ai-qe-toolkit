import { expect, it } from 'vitest';
import { describeLocator } from '../src/locator.js';

it.each([
  ['internal:role=button[name="Place order"i]', 'the "Place order" button'],
  ['internal:role=textbox[name="Say \\"hi\\" >> now"i]', 'the "Say "hi" >> now" field'],
  ['internal:role=button[name=/save/i]', 'the "/save/" button'],
  ['internal:label="Email"i', 'the "Email" field'],
  ['internal:text="Welcome"i', '"Welcome"'],
  ['internal:testid=[data-testid="total"s]', 'the "total" element'],
  ['internal:attr=[placeholder="Search"i]', 'the "Search" field'],
  ['internal:role=listitem >> nth=1', 'the list item (number 2)'],
  ['internal:role=listitem >> internal:has-text="Two"i', 'the list item that contains "Two"'],
  ['internal:role=dialog >> internal:role=button[name="OK"i]', 'the "OK" button in the dialog'],
  ['iframe >> internal:control=enter-frame >> internal:role=button[name="Pay"i]', 'the "Pay" button in the embedded page (`iframe`)'],
  ['#total', '`#total`'],
])('%s', (selector, words) => {
  expect(describeLocator(selector)).toBe(words);
});
