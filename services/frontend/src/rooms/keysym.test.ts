import { describe, expect, it } from "vitest";
import { isReservedByPage, keysymFor } from "./keysym";

// The keysym table is a contract with the input injector inside the container.
// A wrong number here types the wrong character on the remote browser.

describe("keysymFor", () => {
  it("maps ASCII characters to their own code point", () => {
    expect(keysymFor({ key: "a", code: "KeyA" })).toBe(0x61);
    expect(keysymFor({ key: "A", code: "KeyA" })).toBe(0x41);
    expect(keysymFor({ key: " ", code: "Space" })).toBe(0x20);
    expect(keysymFor({ key: "7", code: "Digit7" })).toBe(0x37);
  });

  it("maps Latin-1 characters to their own code point too", () => {
    expect(keysymFor({ key: "é", code: "KeyE" })).toBe(0xe9);
  });

  it("maps characters beyond Latin-1 into the Unicode plane", () => {
    // ش is U+0634, so 0x01000000 + 0x0634
    expect(keysymFor({ key: "ش", code: "KeyA" })).toBe(0x01000634);
  });

  it("maps the editing and navigation keys", () => {
    expect(keysymFor({ key: "Enter", code: "Enter" })).toBe(0xff0d);
    expect(keysymFor({ key: "Backspace", code: "Backspace" })).toBe(0xff08);
    expect(keysymFor({ key: "Tab", code: "Tab" })).toBe(0xff09);
    expect(keysymFor({ key: "Delete", code: "Delete" })).toBe(0xffff);
    expect(keysymFor({ key: "ArrowUp", code: "ArrowUp" })).toBe(0xff52);
    expect(keysymFor({ key: "PageDown", code: "PageDown" })).toBe(0xff56);
  });

  it("tells left and right modifiers apart by code", () => {
    expect(keysymFor({ key: "Shift", code: "ShiftLeft" })).toBe(0xffe1);
    expect(keysymFor({ key: "Shift", code: "ShiftRight" })).toBe(0xffe2);
    expect(keysymFor({ key: "Control", code: "ControlRight" })).toBe(0xffe4);
  });

  it("numbers the function keys from F1", () => {
    expect(keysymFor({ key: "F1", code: "F1" })).toBe(0xffbe);
    expect(keysymFor({ key: "F12", code: "F12" })).toBe(0xffc9);
  });

  it("returns null for keys X11 has no symbol for", () => {
    expect(keysymFor({ key: "Unidentified", code: "" })).toBeNull();
    expect(keysymFor({ key: "MediaPlayPause", code: "MediaPlayPause" })).toBeNull();
  });

  it("handles a key that is one astral character", () => {
    // An emoji is two UTF-16 units but one code point, and must not be treated
    // as a named key
    expect(keysymFor({ key: "😀", code: "" })).toBe(0x01000000 + 0x1f600);
  });
});

describe("isReservedByPage", () => {
  it("keeps Escape for the page, so pointer lock can be released", () => {
    expect(isReservedByPage({ key: "Escape", ctrlKey: false, metaKey: false })).toBe(true);
  });

  it("keeps the local browser's own tab and window shortcuts", () => {
    expect(isReservedByPage({ key: "t", ctrlKey: true, metaKey: false })).toBe(true);
    expect(isReservedByPage({ key: "W", ctrlKey: false, metaKey: true })).toBe(true);
  });

  it("forwards ordinary typing, including other shortcuts", () => {
    expect(isReservedByPage({ key: "a", ctrlKey: false, metaKey: false })).toBe(false);
    expect(isReservedByPage({ key: "c", ctrlKey: true, metaKey: false })).toBe(false);
  });
});
