import type { ConversationListItem } from '@/features/conversations/api/use-conversations-infinite';

import {
  addTagToPreview,
  mapContactTags,
  removeTagFromPreview,
  TAG_PREVIEW_LIMIT,
} from './conversation-tags';

type Contact = NonNullable<ConversationListItem['contact']>;

const tag = (id: string, name: string) => ({ id, name, color: null });
const contact = (tagPreview: Contact['tagPreview'], tagCount = tagPreview.length): Contact =>
  ({ id: 'c1', tagPreview, tagCount }) as unknown as Contact;

describe('addTagToPreview', () => {
  it('counts the tag and keeps the preview sorted by name then id', () => {
    const next = addTagToPreview(contact([tag('1', 'B')]), tag('2', 'A'));
    expect(next.tagPreview.map((t) => t.id)).toEqual(['2', '1']);
    expect(next.tagCount).toBe(2);
  });

  it('breaks name ties by numeric id, not text order', () => {
    const next = addTagToPreview(contact([tag('10', 'A')]), tag('9', 'A'));
    expect(next.tagPreview.map((t) => t.id)).toEqual(['9', '10']);
  });

  it('keeps only the first TAG_PREVIEW_LIMIT tags but still counts the rest', () => {
    const full = contact([tag('1', 'A'), tag('2', 'B'), tag('3', 'C')], 3);
    const next = addTagToPreview(full, tag('4', 'Z'));
    expect(next.tagPreview).toHaveLength(TAG_PREVIEW_LIMIT);
    expect(next.tagPreview.map((t) => t.id)).toEqual(['1', '2', '3']);
    expect(next.tagCount).toBe(4);
  });

  it('is a no-op (same reference) when the tag is already previewed', () => {
    const c = contact([tag('1', 'A')]);
    expect(addTagToPreview(c, tag('1', 'A'))).toBe(c);
  });
});

describe('removeTagFromPreview', () => {
  it('removes a previewed tag and decrements the count', () => {
    const next = removeTagFromPreview(contact([tag('1', 'A'), tag('2', 'B')]), '1');
    expect(next.tagPreview.map((t) => t.id)).toEqual(['2']);
    expect(next.tagCount).toBe(1);
  });

  it('only decrements the count for a tag outside a full preview', () => {
    const full = contact([tag('1', 'A'), tag('2', 'B'), tag('3', 'C')], 5);
    const next = removeTagFromPreview(full, '9');
    expect(next.tagPreview).toBe(full.tagPreview);
    expect(next.tagCount).toBe(4);
  });

  it('is a no-op for an unknown tag when the preview holds every tag', () => {
    const c = contact([tag('1', 'A')]);
    expect(removeTagFromPreview(c, '9')).toBe(c);
  });

  it('never drops the count below 0', () => {
    const next = removeTagFromPreview(contact([tag('1', 'A')], 0), '1');
    expect(next.tagCount).toBe(0);
  });
});

describe('mapContactTags', () => {
  const row = (id: string, contactId: string) =>
    ({ id, contactId, contact: contact([tag('1', 'A')]) }) as unknown as ConversationListItem;

  it('only rewrites rows of the given contact', () => {
    const rows = [row('r1', 'c1'), row('r2', 'c2')];
    const next = mapContactTags('c1', (c) => removeTagFromPreview(c, '1'))(rows);
    expect(next[0].contact?.tagPreview).toEqual([]);
    expect(next[1]).toBe(rows[1]);
  });

  it('returns the same array when nothing changed', () => {
    const rows = [row('r1', 'c1')];
    expect(mapContactTags('c1', (c) => addTagToPreview(c, tag('1', 'A')))(rows)).toBe(rows);
  });
});
