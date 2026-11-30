import { flattenContactPages } from './use-contacts-infinite';

type Pages = Parameters<typeof flattenContactPages>[0];

const page = (...ids: string[]) => ({ data: ids.map((id) => ({ id })), pageCount: 2 });

describe('flattenContactPages', () => {
  it('returns an empty list for undefined pages', () => {
    expect(flattenContactPages(undefined)).toEqual([]);
  });

  it('drops a contact that shifted onto a second page', () => {
    const pages = [page('a', 'b'), page('b', 'c')] as unknown as Pages;

    expect(flattenContactPages(pages).map((contact) => contact.id)).toEqual(['a', 'b', 'c']);
  });
});
