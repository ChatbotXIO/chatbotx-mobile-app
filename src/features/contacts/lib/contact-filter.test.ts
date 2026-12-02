import { countConditions, getTagIds, setTagIds, type ContactFilter } from './contact-filter';

describe('contact-filter helpers', () => {
  it('reads no tag ids from an empty filter', () => {
    expect(getTagIds(undefined)).toEqual([]);
  });

  it('adds a tags condition defaulting to the and operator', () => {
    const filter = setTagIds(undefined, ['1', '2']);

    expect(filter).toEqual({
      operator: 'and',
      conditions: [{ field: 'tags', operator: 'in', value: ['1', '2'] }],
    });
    expect(getTagIds(filter)).toEqual(['1', '2']);
    expect(countConditions(filter)).toBe(1);
  });

  it('replaces the existing tags condition', () => {
    const filter = setTagIds(setTagIds(undefined, ['1']), ['3']);

    expect(getTagIds(filter)).toEqual(['3']);
    expect(countConditions(filter)).toBe(1);
  });

  it('returns undefined when the last condition is removed', () => {
    expect(setTagIds(setTagIds(undefined, ['1']), [])).toBeUndefined();
  });

  it('keeps unrelated conditions and the operator', () => {
    const base = {
      operator: 'or',
      conditions: [{ field: 'locale', operator: 'in', value: ['vi'] }],
    } as ContactFilter;

    const withTags = setTagIds(base, ['5']);
    expect(withTags?.operator).toBe('or');
    expect(countConditions(withTags)).toBe(2);

    expect(setTagIds(withTags, [])).toEqual(base);
  });
});
