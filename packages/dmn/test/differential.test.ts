import { describe, expect, test } from 'bun:test';
import { evaluate as oracle } from 'feelin';
import { toJson } from '../src';
import { feel } from './support';

/**
 * Differential test against feelin (the FEEL interpreter of bpmn.io): random expressions must give the same value in
 * both. feelin computes with doubles: the operations stay on small integers, where the two arithmetics agree. It also swaps
 * reversed bounds (`5 between 9 and 1`), which the specification does not: bounds are generated in order.
 */
function generator(seed: number) {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)];
  const number = (d: number): string => (d <= 0 ? pick(['1', '2', '3', '5', '8', '10', 'x', 'y', 'Big Total']) : pick([
    () => `(${number(d - 1)} + ${number(d - 1)})`, () => `(${number(d - 1)} - ${number(d - 1)})`, () => `${number(d - 1)} * ${number(0)}`, () => `if ${bool(d - 1)} then ${number(d - 1)} else ${number(d - 1)}`.replace(/^(.*)$/, '($1)'),
    () => `count(${list(d - 1)})`, () => `max([${number(d - 1)}, ${number(0)}])`, () => `sum([${number(d - 1)}, ${number(0)}])`, () => `abs(${number(d - 1)})`, () => `string length(${text(d - 1)})`, () => `floor(${number(d - 1)} / 2)`,
  ])());
  const bool = (d: number): string => (d <= 0 ? pick(['true', 'false', 'flag']) : pick([
    () => `(${number(d - 1)} ${pick(['<', '<=', '>', '>=', '=', '!='])} ${number(d - 1)})`, () => `(${bool(d - 1)} and ${bool(d - 1)})`, () => `(${bool(d - 1)} or ${bool(d - 1)})`, () => `not(${bool(d - 1)})`,
    () => `(${number(d - 1)} in [${pick(['1', '3', 'x'])}..${number(0)} + 20])`, () => `(some i in ${list(d - 1)} satisfies i > ${number(0)})`, () => `(every i in ${list(d - 1)} satisfies i < ${number(0)})`, () => `contains(${text(d - 1)}, "a")`, () => `list contains(${list(d - 1)}, ${number(0)})`, () => `(${number(d - 1)} between ${pick(['1', '5', 'y'])} and 12)`,
  ])());
  const list = (d: number): string => (d <= 0 ? pick(['[1, 2, 3]', '[x, y, 4]', 'items']) : pick([
    () => `(for i in ${list(d - 1)} return i + ${number(0)})`, () => `${list(0)}[item > ${number(0)}]`, () => `reverse(${list(d - 1)})`, () => `concatenate(${list(0)}, [${number(d - 1)}])`, () => `distinct values(${list(d - 1)})`, () => `append(${list(0)}, ${number(0)})`,
  ])());
  const text = (d: number): string => (d <= 0 ? pick(['"abc"', '"Banana"', 'name']) : pick([() => `upper case(${text(d - 1)})`, () => `(${text(0)} + ${text(0)})`, () => `substring(${text(0)}, 2)`, () => `lower case(${text(d - 1)})`, () => `string(${number(0)})`])());
  return () => pick([() => number(3), () => bool(3), () => list(2), () => text(2)])();
}

describe('FEEL against an independent implementation', () => {
  test('4,000 random expressions agree with feelin', () => {
    const vars = { x: 7, y: 3, 'Big Total': 42, flag: true, items: [4, 9, 2, 9], name: 'Alan' };
    const next = generator(20240229);
    const differ: string[] = [];
    for (let i = 0; i < 4000; i++) {
      const source = next();
      let theirs: unknown;
      try { theirs = (oracle as any)(source, vars); } catch (e) { differ.push(`${source}: feelin threw ${(e as Error).message}`); continue; }
      if (theirs && typeof theirs === 'object' && 'value' in theirs) theirs = (theirs as { value: unknown }).value;
      const mine = toJson(feel(source, vars));
      if (JSON.stringify(mine) !== JSON.stringify(theirs === undefined ? null : theirs)) differ.push(`${source}: ours ${JSON.stringify(mine)}, theirs ${JSON.stringify(theirs)}`);
    }
    expect(differ.slice(0, 10)).toEqual([]);
  });
});
