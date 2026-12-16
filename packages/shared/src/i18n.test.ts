import { describe, expect, it } from 'vitest';
import { createMessages, translationProblems } from './i18n.js';

const en = {
  a: {
    hello: 'Hello {name}',
    items_one: '{count} item',
    items_other: '{count} items',
    rich: 'Signed in as <b>{email}</b>. <link>Change</link>',
  },
};

describe('translations', () => {
  it('fills in values and picks the plural form', () => {
    const m = createMessages('en', en, en);
    expect(m.text('a.hello', { name: 'Ada' })).toBe('Hello Ada');
    expect([0, 1, 2].map((count) => m.text('a.items', { count }))).toEqual(['0 items', '1 item', '2 items']);
    expect(m.text('a.hello', { name: null })).toBe('Hello ');
    expect(m.text('a.hello')).toBe('Hello {name}');
    expect(m.text('a.nothing')).toBe('a.nothing');
  });

  it('splits a message at its tags; a value can never add one', () => {
    const m = createMessages('en', en, en);
    expect(m.parts('a.rich', { email: '<link>evil</link>' })).toEqual([
      'Signed in as ',
      { tag: 'b', text: '<link>evil</link>' },
      '. ',
      { tag: 'link', text: 'Change' },
    ]);
  });

  it("another language falls back to English for what it leaves out, and uses its own plural rules", () => {
    const pl = { a: { items_one: '{count} rzecz', items_few: '{count} rzeczy', items_many: '{count} rzeczy!', items_other: '{count} rzeczy?' } };
    const m = createMessages('pl', pl, en);
    expect([1, 3, 5].map((count) => m.text('a.items', { count }))).toEqual(['1 rzecz', '3 rzeczy', '5 rzeczy!']);
    expect(m.text('a.hello', { name: 'Ada' })).toBe('Hello Ada');
    expect(translationProblems(pl, en)).toEqual({ problems: [], missing: 2 });
  });

  it('finds mistakes in a translation', () => {
    const { problems } = translationProblems({ a: { hello: 'Bonjour', rich: 'Connecté : <b>{email}</b>', oops: 'x' } }, en);
    expect(problems).toEqual([
      'a.hello: needs exactly these: {name}',
      'a.rich: needs exactly these: </b> </link> <b> <link> {email}',
      'a.oops: not in the English file',
    ]);
  });
});
