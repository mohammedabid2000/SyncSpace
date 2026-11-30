// Browser key → X11 keysym.
//
// The remote browser runs under X11, and the input injector on Dev 2's side speaks
// keysyms, not `KeyboardEvent.key`. This table is the frontend's half of that
// contract: every key the overlay captures is translated here before it goes on
// the wire.
//
// Reference: X11's keysymdef.h. Printable characters follow the standard rule —
// Latin-1 maps to its own code point, everything else to 0x01000000 + code point.

/** Keys with a name rather than a character. */
const NAMED: Record<string, number> = {
  Backspace: 0xff08,
  Tab: 0xff09,
  Enter: 0xff0d,
  Escape: 0xff1b,
  Delete: 0xffff,
  Insert: 0xff63,

  Home: 0xff50,
  End: 0xff57,
  PageUp: 0xff55,
  PageDown: 0xff56,
  ArrowLeft: 0xff51,
  ArrowUp: 0xff52,
  ArrowRight: 0xff53,
  ArrowDown: 0xff54,

  Shift: 0xffe1,
  Control: 0xffe3,
  Alt: 0xffe9,
  Meta: 0xffeb,
  CapsLock: 0xffe5,
  NumLock: 0xff7f,
  ScrollLock: 0xff14,

  PrintScreen: 0xff61,
  Pause: 0xff13,
  Menu: 0xff67,
};

/** Left and right modifiers differ in X11; `KeyboardEvent.code` tells them apart. */
const NAMED_BY_CODE: Record<string, number> = {
  ShiftLeft: 0xffe1,
  ShiftRight: 0xffe2,
  ControlLeft: 0xffe3,
  ControlRight: 0xffe4,
  AltLeft: 0xffe9,
  AltRight: 0xffea,
  MetaLeft: 0xffeb,
  MetaRight: 0xffec,
  NumpadEnter: 0xff8d,
};

/** F1 is 0xFFBE and the rest follow in order, up to F24. */
function functionKey(key: string): number | null {
  const match = key.match(/^F([1-9]|1[0-9]|2[0-4])$/);
  return match ? 0xffbd + Number(match[1]) : null;
}

/**
 * The keysym for a key event, or null for keys with no X11 equivalent
 * (`Unidentified`, and the media keys the virtual browser has no use for).
 */
export function keysymFor(event: Pick<KeyboardEvent, "key" | "code">): number | null {
  const byCode = NAMED_BY_CODE[event.code];
  if (byCode) return byCode;

  const named = NAMED[event.key];
  if (named) return named;

  const fn = functionKey(event.key);
  if (fn) return fn;

  // A single character: use its code point. `key` is already the shifted
  // character, so "A" and "a" arrive as different keys and need no extra work.
  if ([...event.key].length === 1) {
    const codePoint = event.key.codePointAt(0);
    if (codePoint === undefined) return null;
    return codePoint <= 0xff ? codePoint : 0x01000000 + codePoint;
  }

  return null;
}

/**
 * Keys the page must keep for itself. Tab would walk focus out of the overlay and
 * the browser shortcuts would act on the local browser rather than the remote one,
 * which is confusing enough to be worth not forwarding.
 */
export function isReservedByPage(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey">): boolean {
  if (event.key === "Escape") return true;
  // Leave the local browser's own window and tab shortcuts alone
  if ((event.ctrlKey || event.metaKey) && ["t", "n", "w", "q", "r"].includes(event.key.toLowerCase())) {
    return true;
  }
  return false;
}
