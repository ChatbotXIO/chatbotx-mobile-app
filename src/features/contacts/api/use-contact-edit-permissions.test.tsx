import { renderHook } from '@testing-library/react-native';

import { useContactEditPermissions } from './use-contact-edit-permissions';

let mockUserId: string | null = '1';
let mockMembers:
  | {
      userId: string;
      permissions: { superAdmin: boolean; contacts: boolean; emailAndPhone: boolean };
    }[]
  | undefined;
let mockError: Error | null = null;

jest.mock('@/features/permissions/use-permissions', () => ({
  useWorkspaceMembersList: () => ({ data: mockMembers, error: mockError }),
}));
jest.mock('@/stores/use-auth-store', () => ({
  useAuthStore: (selector: (state: { user: { id: string } | null }) => unknown) =>
    selector({ user: mockUserId ? { id: mockUserId } : null }),
}));

beforeEach(() => {
  mockUserId = '1';
  mockMembers = undefined;
  mockError = null;
});

it.each([
  ['loading', undefined, null],
  ['missing membership', [], null],
  [
    'query failure',
    [{ userId: '1', permissions: { superAdmin: true, contacts: true, emailAndPhone: true } }],
    new Error('Offline'),
  ],
] as const)('denies editing for %s', async (_label, members, error) => {
  mockMembers = members ? [...members] : undefined;
  mockError = error;
  const { result } = await renderHook(() => useContactEditPermissions('10'));
  expect(result.current).toEqual({ canEditContact: false, canEditEmailAndPhone: false });
});

it.each([
  [false, false, true, false, false],
  [false, true, false, true, false],
  [false, true, true, true, true],
  [true, false, false, true, true],
])(
  'uses the current member permission bits (%s, %s, %s)',
  async (superAdmin, contacts, emailAndPhone, canEditContact, canEditEmailAndPhone) => {
    mockMembers = [
      { userId: '2', permissions: { superAdmin: true, contacts: true, emailAndPhone: true } },
      { userId: '1', permissions: { superAdmin, contacts, emailAndPhone } },
    ];
    const { result } = await renderHook(() => useContactEditPermissions('10'));
    expect(result.current).toEqual({ canEditContact, canEditEmailAndPhone });
  },
);

it('denies editing after sign-out even with cached members', async () => {
  mockUserId = null;
  mockMembers = [
    { userId: '1', permissions: { superAdmin: true, contacts: true, emailAndPhone: true } },
  ];
  const { result } = await renderHook(() => useContactEditPermissions('10'));
  expect(result.current.canEditContact).toBe(false);
});
