import { act, renderHook } from '@testing-library/react-native';

import { useLazySheet } from './use-lazy-sheet';

describe('useLazySheet', () => {
  it('stays unmounted until the first present()', async () => {
    const { result } = await renderHook(() => useLazySheet());

    expect(result.current[1].mounted).toBe(false);

    await act(async () => {
      result.current[1].present();
    });

    expect(result.current[1].mounted).toBe(true);
  });

  it('presents once the sheet has mounted and populated its ref', async () => {
    const present = jest.fn();
    const { result, rerender } = await renderHook(() => useLazySheet());

    await act(async () => {
      result.current[1].present();
    });
    // Simulate the sheet attaching its ref after it mounts.
    (result.current[0] as { current: unknown }).current = { present, dismiss: jest.fn() };
    await rerender({});
    expect(present).not.toHaveBeenCalled();

    // A second present() with a populated ref presents immediately.
    await act(async () => {
      result.current[1].present();
    });
    expect(present).toHaveBeenCalledTimes(1);
  });
});
