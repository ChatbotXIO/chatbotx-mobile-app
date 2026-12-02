import { render, screen } from '@testing-library/react-native';

import { initI18n } from '@/i18n';

import { ConversationTagRow } from './conversation-tag-row';

beforeAll(() => {
  initI18n();
});

const HIDDEN = { includeHiddenElements: true };
const tag = (n: number) => ({ id: String(n), name: `Tag ${n}`, color: null });

describe('ConversationTagRow', () => {
  it('renders nothing without tags', async () => {
    await render(<ConversationTagRow tags={{ preview: [], count: 0 }} />);
    expect(screen.queryByText(/Tag/, HIDDEN)).toBeNull();
  });

  it('renders every tag when they fit', async () => {
    await render(<ConversationTagRow tags={{ preview: [tag(1), tag(2)], count: 2 }} />);
    expect(screen.getByText('Tag 1', HIDDEN)).toBeTruthy();
    expect(screen.getByText('Tag 2', HIDDEN)).toBeTruthy();
    expect(screen.queryByText(/^\+/, HIDDEN)).toBeNull();
  });

  it('counts overflow from the total, not the 3-tag preview', async () => {
    await render(<ConversationTagRow tags={{ preview: [tag(1), tag(2), tag(3)], count: 7 }} />);
    expect(screen.getByText('Tag 1', HIDDEN)).toBeTruthy();
    expect(screen.getByText('Tag 2', HIDDEN)).toBeTruthy();
    expect(screen.queryByText('Tag 3', HIDDEN)).toBeNull();
    expect(screen.getByText('+5', HIDDEN)).toBeTruthy();
  });
});
