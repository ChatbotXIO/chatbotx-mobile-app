import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Defers mounting a bottom sheet until the first time it is opened. Sheets that fire a `useQuery`
 * on mount (flows, saved replies, templates, sequences) would otherwise fetch on every chat open
 * even if the user never touches them.
 *
 * The sheet's ref is still null on the render that flips `mounted`, so the first `present()` is
 * deferred to an effect that runs once the sheet has mounted and its ref is populated.
 * Render the sheet only while `mounted` is true, passing it the returned ref.
 */
export function useLazySheet() {
  const ref = useRef<BottomSheetModal>(null);
  const [mounted, setMounted] = useState(false);
  const pendingPresent = useRef(false);

  useEffect(() => {
    if (mounted && pendingPresent.current) {
      pendingPresent.current = false;
      ref.current?.present();
    }
  }, [mounted]);

  const present = useCallback(() => {
    if (ref.current) {
      ref.current.present();
      return;
    }
    pendingPresent.current = true;
    setMounted(true);
  }, []);

  const dismiss = useCallback(() => {
    ref.current?.dismiss();
  }, []);

  // The ref is returned apart from the controls: an object holding a ref makes every property read
  // in render look like a ref access to `react-hooks/refs`.
  return [ref, { mounted, present, dismiss }] as const;
}
