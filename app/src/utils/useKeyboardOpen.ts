import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';

/**
 * True while the on-screen keyboard is showing.
 *
 * Used by the surfaces that pad their bottom edge for the system navigation
 * area (Sheet, BottomBar). While the keyboard is open it covers that area, so
 * the padding would only show as an empty band between the action and the
 * keyboard.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setOpen(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setOpen(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  return open;
}
