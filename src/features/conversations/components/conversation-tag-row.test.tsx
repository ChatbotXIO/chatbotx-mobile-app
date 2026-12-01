import { render, screen } from '@testing-library/react-native';

import { initI18n } from '@/i18n';

import { ConversationTagRow } from './conversation-tag-row';

beforeAll(() => {
  initI18n();
});

const HIDDEN = { includeHiddenElements: true };
const tag = (n: number) => ({ id: `t${n}`, name: `Tag ${n}` });

describe('ConversationTagRow', () => {
  it('renders nothing without tags', async () => {
    await render(<ConversationTagRow tags={[]} />);
    expect(screen.queryByText(/Tag/, HIDDEN)).toBeNull();
  });

  it('renders every tag up to the max', async () => {
    await render(<ConversationTagRow tags={[tag(1), tag(2)]} />);
    expect(screen.getByText('Tag 1', HIDDEN)).toBeTruthy();
    expect(screen.getByText('Tag 2', HIDDEN)).toBeTruthy();
    expect(screen.queryByText(/^\+/, HIDDEN)).toBeNull();
  });

  it('collapses extra tags into a +N count', async () => {
    await render(<ConversationTagRow tags={[1, 2, 3, 4, 5].map(tag)} />);
    expect(screen.getByText('Tag 1', HIDDEN)).toBeTruthy();
    expect(screen.getByText('Tag 2', HIDDEN)).toBeTruthy();
    expect(screen.queryByText('Tag 3', HIDDEN)).toBeNull();
    expect(screen.getByText('+3', HIDDEN)).toBeTruthy();
  });
});
