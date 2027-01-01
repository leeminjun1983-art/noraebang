import { describe, expect, it } from 'vitest';
import { Lists, TextsMaker } from './packed';

describe('long lists in little memory (D-251) [F-M02-29]', () => {
  it('gives back every text, and where a part of one stands', () => {
    const maker = new TextsMaker();
    const texts = ['|좋은날|goodday|', '', 'one\nline', '|날|', '👍 |좋은날개|'];
    for (const text of texts) maker.add(text);
    const packed = maker.done();
    expect(packed.length).toBe(5);
    expect(texts.map((_, i) => packed.at(i))).toEqual(['|좋은날|goodday|', '', 'one line', '|날|', '👍 |좋은날개|']);
    const found = (part: string) => {
      const out: number[] = [];
      packed.find(part, (i) => out.push(i));
      return out;
    };
    expect(found('좋은날')).toEqual([0, 4]);
    expect(found('|좋은날|')).toEqual([0]);
    expect(found('\n|')).toEqual([0, 3]);
    expect(found('\n\n')).toEqual([1]);
    expect(found('없음')).toEqual([]);
    expect(found('')).toEqual([]);
  });

  it('holds more than it first has room for', () => {
    const maker = new TextsMaker();
    for (let i = 0; i < 20_000; i += 1) maker.add(`노래 ${i}`);
    const packed = maker.done();
    expect([packed.at(0), packed.at(9_999), packed.at(19_999)]).toEqual(['노래 0', '노래 9999', '노래 19999']);
  });

  it('keeps each owner’s numbers in the order given', () => {
    const lists = new Lists(3, (put) => [[2, 7], [0, 5], [2, 1]].forEach(([owner, item]) => put(owner!, item!)));
    expect([0, 1, 2].map((owner) => [...lists.of(owner)])).toEqual([[5], [], [7, 1]]);
    expect(lists.count(2)).toBe(2);
  });
});
