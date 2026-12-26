import { describe, expect, it } from 'vitest';
import { parseStories } from '../src/parse.js';
import { questions } from '../src/questions.js';
import { allRules, draftCases } from '../src/rules.js';

const NARRATIVE = 'As a customer, I want to pay by card so that I get my order.\n\n';
const story = (criteria: string) => parseStories(`# PAY-1 Pay by card\n\n${NARRATIVE}${criteria}`)[0]!;
const rules = (criterion: string) => allRules(story(`## Acceptance criteria\n- ${criterion}\n`)).map((r) => r.text);

describe('reading a story', () => {
  it.each([
    ['numbers', '## Acceptance criteria\n1. The card is charged\n2. An expired card is refused\n'],
    ['checkboxes', '## Acceptance Criteria\n- [ ] The card is charged\n- [x] An expired card is refused\n'],
    ['bold heading', '**Acceptance Criteria:**\n\n* The card is charged\n* An expired card is refused\n\n**Notes**\n* Ask Ravi about refunds\n'],
    ['Jira markup', 'h3. Acceptance Criteria\n# The card is charged\n# An expired card is refused\n\nh3. Notes\n# Ask Ravi\n'],
    ['labelled lines', 'Acceptance criteria\nAC1: The card is charged\nAC2: An expired card is refused\n'],
    ['a table', '## Acceptance criteria\n| ID | Criteria |\n|---|---|\n| AC1 | The card is charged |\n| AC2 | An expired card is refused |\n'],
    ['HTML breaks', '## Acceptance criteria<br>\n- The card is charged<br>\n- An expired card is refused<br>\n'],
    ['Windows line ends', '## Acceptance criteria\r\n- The card is charged\r\n- An expired card is refused\r\n'],
  ])('finds the criteria in %s', (_, text) => {
    const s = text.startsWith('h3.') ? parseStories(`h2. PAY-1 Pay by card\n\n${NARRATIVE}${text}`)[0]! : story(text);
    expect(s).toMatchObject({ key: 'PAY-1', title: 'Pay by card', role: 'customer', want: 'pay by card', benefit: 'I get my order' });
    expect(s.criteria).toEqual([{ id: 'AC1', text: 'The card is charged' }, { id: 'AC2', text: 'An expired card is refused' }]);
  });

  it.each([
    ['one line', '## Acceptance criteria\n- Given a full cart, when I pay, then I see "Thank you"\n- Given an empty cart, when I pay, then I see "Your cart is empty"\n'],
    ['bold steps', '## Acceptance criteria\n**Given** a full cart\n**When** I pay\n**Then** I see "Thank you"\n\n**Given** an empty cart\n**When** I pay\n**Then** I see "Your cart is empty"\n'],
    ['scenarios', '## Acceptance criteria\nScenario: Full\n  Given a full cart\n  When I pay\n  Then I see "Thank you"\n\nScenario: Empty\n  Given an empty cart\n  When I pay\n  Then I see "Your cart is empty"\n'],
    ['a code block', '## Scenario\n\n**Gherkin syntax**:\n\n```gherkin\nGiven a full cart\nWhen I pay\nThen I see "Thank you"\n\nGiven an empty cart\nWhen I pay\nThen I see "Your cart is empty"\n```\n\nMore about carts.\n\n## Validation\nTBC\n'],
  ])('reads Given, When, Then as %s', (_, text) => {
    expect(story(text).criteria.map((c) => c.gwt)).toEqual([
      { given: ['a full cart'], when: ['I pay'], then: ['I see "Thank you"'] },
      { given: ['an empty cart'], when: ['I pay'], then: ['I see "Your cart is empty"'] },
    ]);
  });

  it('reads several stories in one file', () => {
    const s = parseStories(`## AB-1 One\n${NARRATIVE}### Acceptance criteria\n- First\n\n## AB-2 Two\n${NARRATIVE}### Acceptance criteria\n- Second\n`);
    expect(s.map((x) => [x.key, x.criteria.map((c) => c.text)])).toEqual([['AB-1', ['First']], ['AB-2', ['Second']]]);
  });

  it('keeps the labels it is given', () => {
    expect(story('Acceptance criteria\nAC3: One\nAC7: Two\n').criteria.map((c) => c.id)).toEqual(['AC3', 'AC7']);
  });
});

describe('splitting a criterion into rules', () => {
  it.each([
    ['The link expires after 30 minutes and can be used only once', ['The link expires after 30 minutes', 'The link can be used only once']],
    ['The password must be at least 10 characters and include a number', ['The password must be at least 10 characters', 'The password must include a number']],
    ['Codes are 4 to 12 characters, uppercase letters and digits only', ['Codes are 4 to 12 characters', 'Codes are uppercase letters and digits only']],
    ['If the card is declined, show "Sorry, try again" and keep the cart', ['If the card is declined, show "Sorry, try again"', 'If the card is declined, keep the cart']],
    ['Admins can edit and delete comments', ['Admins can edit comments', 'Admins can delete comments']],
    ['Only admins can delete users. Deleted users cannot log in.', ['Only admins can delete users', 'Deleted users cannot log in']],
    ['The form has name, email and phone fields', ['The form has name, email and phone fields']],
    ['It shows "Saved and sent. It is done"', ['It shows "Saved and sent. It is done"']],
  ])('%s', (text, expected) => expect(rules(text)).toEqual(expected));
});

describe('drafting and asking', () => {
  it('drafts both sides of a limit', () => {
    const cases = draftCases(story('## Acceptance criteria\n- A code is 4 to 12 characters\n'));
    expect(cases.map((c) => [c.steps[0], c.type])).toEqual([
      ['Try it with 3 characters', 'negative'], ['Try it with 4 characters', 'boundary'],
      ['Try it with 12 characters', 'boundary'], ['Try it with 13 characters', 'negative'],
    ]);
  });

  it.each([
    ['The page loads quickly', /How fast is "quickly"/],
    ['The user is notified', /Notified how/],
    ['The account is locked after 3 failed attempts', /is attempt 3 still processed/],
    ['Orders between 500 and 900 qualify', /are both ends included/],
    ['An invalid card shows an error message', /What does the message say/],
  ])('asks about "%s"', (text, q) => {
    expect(questions(story(`## Acceptance criteria\n- ${text}\n`)).map((x) => x.text).join('\n')).toMatch(q);
  });

  it('asks nothing when the story is clear', () => {
    expect(questions(story('## Acceptance criteria\n- An expired card shows "Your card has expired"\n- A paid order appears in the order list within 2 seconds\n'))).toEqual([]);
  });
});
