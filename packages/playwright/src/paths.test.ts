import { describe, expect, it } from 'vitest';
import { claim, sanitizeKeyPart } from './keys.ts';
import { appendPathSegment, collectComboboxOptions, collectSnapshot, truncate } from './paths.ts';

describe('paths', () => {
  it('sanitizes key parts and claims unique keys', () => {
    expect(sanitizeKeyPart('Hello World! 123')).toBe('hello_world_123');
    expect(sanitizeKeyPart('   --test__ ')).toBe('test');
    expect(sanitizeKeyPart('')).toBe('item');

    const used = new Set<string>();
    expect(claim('action', used)).toBe('action');
    expect(claim('action', used)).toBe('action_2');
    expect(claim('action', used)).toBe('action_3');
  });

  it('deduplicates path segments and truncated matches in appendPathSegment', () => {
    const path1 = appendPathSegment(['Header'], 'Navigation');
    expect(path1).toEqual(['Header', 'Navigation']);

    const path2 = appendPathSegment(path1, 'Navigation');
    expect(path2).toEqual(['Header', 'Navigation']);

    const longTitle = 'A'.repeat(50);
    const path3 = appendPathSegment(['Articles'], truncate(longTitle, 40));
    expect(path3).toEqual(['Articles', truncate(longTitle, 40)]);

    const path4 = appendPathSegment(path3, longTitle);
    expect(path4).toEqual(['Articles', truncate(longTitle, 40)]);
  });

  it("collects a combobox's options with their refs, skipping disabled ones", () => {
    const node = {
      role: 'combobox',
      children: [
        { role: 'option', name: 'Apple', ref: 'e1' },
        { role: 'option', name: 'Banana', disabled: true, ref: 'e2' },
        { role: 'option', name: 'Orange', ref: 'e3' },
        { role: 'option', name: 'Apple', ref: 'e4' },
        { role: 'option', name: 'Apple', ref: 'e5' },
      ],
    };

    const options = collectComboboxOptions(node);
    expect(options).toEqual([
      { name: 'Apple', ref: 'e1', index: 0 },
      { name: 'Orange', ref: 'e3', index: 2 },
      { name: 'Apple', ref: 'e4', index: 3 },
      { name: 'Apple', ref: 'e5', index: 4 },
    ]);
  });

  describe("naming a list's items", () => {
    const link = (name: string, ref: string) => ({ role: 'link', name, ref, url: '/' });
    const row = (...children: object[]) => ({ role: 'row', children });
    const pathsOf = (rows: object[]) =>
      collectSnapshot([{ role: 'table', children: rows }]).candidates.map(c => [
        ...c.path,
        c.node.name,
      ]);

    it('names an item by its longest control name, so a story is its title and not its "upvote"', () => {
      expect(
        pathsOf([
          row(link('upvote', 'e1'), link('A story title', 'e2')),
          row(link('upvote', 'e3'), link('Another story', 'e4')),
        ]),
      ).toEqual([
        ['A story title', 'upvote'],
        ['A story title', 'A story title'],
        ['Another story', 'upvote'],
        ['Another story', 'Another story'],
      ]);
    });

    it('leaves an item of one control, or of more than 12, unnamed', () => {
      const many = Array.from({ length: 13 }, (_, i) => link(`link ${i}`, `m${i}`));
      expect(pathsOf([row(link('Only', 'e1')), row(...many)]).map(path => path.length)).toEqual(
        Array.from({ length: 14 }, () => 1),
      );
    });

    it('names a lone article holding 2 to 12 controls without requiring siblings', () => {
      const loneArticle = {
        role: 'article',
        children: [link('Article Title', 'a1'), { role: 'button', name: 'Edit', ref: 'b1' }],
      };
      const { candidates } = collectSnapshot([loneArticle]);
      expect(candidates.map(c => [...c.path, c.node.name])).toEqual([
        ['Article Title', 'Article Title'],
        ['Article Title', 'Edit'],
      ]);
    });

    it('does not name a lone plain box holding controls without siblings', () => {
      const loneBox = {
        role: 'generic',
        children: [link('Box Title', 'a1'), { role: 'button', name: 'Edit', ref: 'b1' }],
      };
      const { candidates } = collectSnapshot([loneBox]);
      expect(candidates.map(c => [...c.path, c.node.name])).toEqual([['Box Title'], ['Edit']]);
    });

    it('names plain boxes whose controls have the same shape, like product cards', () => {
      const card = (name: string, n: number) => ({
        role: 'generic',
        children: [link(name, `n${n}`), { role: 'button', name: 'Add to cart', ref: `b${n}` }],
      });
      const { candidates } = collectSnapshot([
        {
          role: 'generic',
          children: [card('Sauce Labs Backpack', 1), card('Sauce Labs Bike Light', 2)],
        },
      ]);
      expect(candidates.map(c => [...c.path, c.node.name])).toEqual([
        ['Sauce Labs Backpack', 'Sauce Labs Backpack'],
        ['Sauce Labs Backpack', 'Add to cart'],
        ['Sauce Labs Bike Light', 'Sauce Labs Bike Light'],
        ['Sauce Labs Bike Light', 'Add to cart'],
      ]);
    });

    it('numbers siblings that would share a name, so their groups stay apart', () => {
      expect(
        pathsOf([
          row(link('2 hours ago', 'e1'), link('hide', 'e2')),
          row(link('2 hours ago', 'e3'), link('hide', 'e4')),
        ]).map(path => path[0]),
      ).toEqual(['2 hours ago', '2 hours ago', '2 hours ago (2)', '2 hours ago (2)']);
    });
    it('disambiguates sibling item names without suffix collisions (Alpha, Alpha, Alpha (2))', () => {
      const item = (title: string, id: string) => ({
        role: 'article',
        name: title,
        children: [
          { role: 'button', name: 'Edit', ref: `edit-${id}` },
          { role: 'button', name: 'Delete', ref: `del-${id}` },
        ],
      });
      const { candidates } = collectSnapshot([
        item('Alpha', '1'),
        item('Alpha', '2'),
        item('Alpha (2)', '3'),
      ]);
      expect(candidates.map(c => [...c.path, c.node.name])).toEqual([
        ['Alpha', 'Edit'],
        ['Alpha', 'Delete'],
        ['Alpha (2)', 'Edit'],
        ['Alpha (2)', 'Delete'],
        ['Alpha (2) (2)', 'Edit'],
        ['Alpha (2) (2)', 'Delete'],
      ]);
    });

    it('uses accessible name for named items, truncated to 40 characters', () => {
      const longTitle = 'This is a very long product name that exceeds forty characters';
      const itemA = {
        role: 'article',
        name: 'Product A',
        children: [
          { role: 'button', name: 'Edit', ref: 'e1' },
          { role: 'button', name: 'Delete', ref: 'd1' },
        ],
      };
      const itemB = {
        role: 'article',
        name: longTitle,
        children: [
          { role: 'button', name: 'Edit', ref: 'e2' },
          { role: 'button', name: 'Delete', ref: 'd2' },
        ],
      };
      const { candidates } = collectSnapshot([itemA, itemB]);
      expect(candidates.map(c => [...c.path, c.node.name])).toEqual([
        ['Product A', 'Edit'],
        ['Product A', 'Delete'],
        ['This is a very long product name that e…', 'Edit'],
        ['This is a very long product name that e…', 'Delete'],
      ]);
    });
  });
});
