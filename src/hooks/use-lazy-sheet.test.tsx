import { act, render, renderHook } from '@testing-library/react-native';
import { useEffect } from 'react';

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

  it('presents exactly once through the deferred effect when the sheet attaches its ref on mount', async () => {
    const present = jest.fn();

    function Sheet({ sheetRef }: { sheetRef: { current: unknown } }) {
      // Child effects run before the hook's own effect, like a real sheet populating its ref.
      useEffect(() => {
        sheetRef.current = { present, dismiss: jest.fn() };
      }, [sheetRef]);
      return null;
    }

    let controls!: ReturnType<typeof useLazySheet>[1];
    function Host() {
      const [ref, lazy] = useLazySheet();
      controls = lazy;
      return lazy.mounted ? <Sheet sheetRef={ref} /> : null;
    }

    await render(<Host />);
    expect(present).not.toHaveBeenCalled();

    await act(async () => {
      controls.present();
    });

    expect(present).toHaveBeenCalledTimes(1);
  });
});
