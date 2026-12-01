import { describe, expect, it } from "vitest";
import { advance, containRect, toBoxOffset, toStreamPoint, x11Button } from "./pointer";

// The overlay's whole job is turning a click in this window into a point on the
// remote browser's screen. If this maths is wrong, every click lands in the wrong
// place — and it is wrong in a way that looks like a streaming bug, so it is worth
// pinning down here rather than debugging through a WebRTC connection.

describe("containRect", () => {
  it("fills the box when the aspect ratios match", () => {
    const rect = containRect({ width: 1280, height: 720 }, { width: 640, height: 360 });
    expect(rect).toEqual({ left: 0, top: 0, width: 1280, height: 720 });
  });

  it("puts bars on the sides when the box is wider than the stream", () => {
    // 16:9 stream in a 2:1 box → pillarboxed
    const rect = containRect({ width: 1000, height: 500 }, { width: 1280, height: 720 });
    expect(rect.height).toBeCloseTo(500);
    expect(rect.width).toBeCloseTo(888.89, 1);
    expect(rect.left).toBeCloseTo(55.56, 1);
    expect(rect.top).toBe(0);
  });

  it("puts bars above and below when the box is taller than the stream", () => {
    const rect = containRect({ width: 800, height: 800 }, { width: 1280, height: 720 });
    expect(rect.width).toBe(800);
    expect(rect.height).toBeCloseTo(450);
    expect(rect.top).toBeCloseTo(175);
  });

  it("falls back to the box before the first frame reports a size", () => {
    const rect = containRect({ width: 640, height: 480 }, { width: 0, height: 0 });
    expect(rect).toEqual({ left: 0, top: 0, width: 640, height: 480 });
  });

  it("collapses to nothing when the box has no size yet", () => {
    expect(containRect({ width: 0, height: 0 }, { width: 1280, height: 720 })).toEqual({
      left: 0,
      top: 0,
      width: 0,
      height: 0,
    });
  });
});

describe("toStreamPoint", () => {
  const box = { left: 0, top: 0, width: 1280, height: 720 };
  const intrinsic = { width: 1280, height: 720 };

  it("maps the centre of the stream to (0.5, 0.5)", () => {
    const point = toStreamPoint({ clientX: 640, clientY: 360 }, box, intrinsic);
    expect(point).toEqual({ x: 0.5, y: 0.5 });
  });

  it("subtracts the box's own offset in the page", () => {
    const offsetBox = { left: 100, top: 50, width: 1280, height: 720 };
    const point = toStreamPoint({ clientX: 740, clientY: 410 }, offsetBox, intrinsic);
    expect(point).toEqual({ x: 0.5, y: 0.5 });
  });

  it("is resolution independent: the same point in a smaller box", () => {
    const small = { left: 0, top: 0, width: 320, height: 180 };
    const point = toStreamPoint({ clientX: 160, clientY: 90 }, small, intrinsic);
    expect(point).toEqual({ x: 0.5, y: 0.5 });
  });

  it("accounts for the letterbox offset rather than mapping to the box", () => {
    // 16:9 stream in a square box: 175px bars top and bottom
    const square = { left: 0, top: 0, width: 800, height: 800 };
    const point = toStreamPoint({ clientX: 400, clientY: 400 }, square, {
      width: 1280,
      height: 720,
    });
    expect(point!.x).toBeCloseTo(0.5);
    expect(point!.y).toBeCloseTo(0.5);
  });

  it("returns null in the letterbox bars, where there is no stream to point at", () => {
    const square = { left: 0, top: 0, width: 800, height: 800 };
    // y = 50 is inside the top bar (bar is 175px tall)
    expect(toStreamPoint({ clientX: 400, clientY: 50 }, square, { width: 1280, height: 720 })).toBeNull();
  });

  it("returns null outside the box entirely", () => {
    expect(toStreamPoint({ clientX: -10, clientY: 360 }, box, intrinsic)).toBeNull();
    expect(toStreamPoint({ clientX: 1400, clientY: 360 }, box, intrinsic)).toBeNull();
  });

  it("maps the corners to the corners", () => {
    expect(toStreamPoint({ clientX: 0, clientY: 0 }, box, intrinsic)).toEqual({ x: 0, y: 0 });
    expect(toStreamPoint({ clientX: 1280, clientY: 720 }, box, intrinsic)).toEqual({ x: 1, y: 1 });
  });
});

describe("toBoxOffset", () => {
  it("is the inverse of toStreamPoint", () => {
    const box = { width: 1000, height: 500 };
    const intrinsic = { width: 1280, height: 720 };
    const offset = toBoxOffset({ x: 0.5, y: 0.5 }, box, intrinsic);
    expect(offset.left).toBeCloseTo(500);
    expect(offset.top).toBeCloseTo(250);
  });

  it("clamps a cursor that arrives out of range", () => {
    const offset = toBoxOffset({ x: 2, y: -1 }, { width: 400, height: 225 }, { width: 400, height: 225 });
    expect(offset.left).toBe(400);
    expect(offset.top).toBe(0);
  });
});

describe("advance", () => {
  const content = { width: 1000, height: 500 };

  it("moves the locked cursor by the reported deltas", () => {
    const next = advance({ x: 0.5, y: 0.5 }, { movementX: 100, movementY: -50 }, content);
    expect(next.x).toBeCloseTo(0.6);
    expect(next.y).toBeCloseTo(0.4);
  });

  it("stops at the edges instead of running off the stream", () => {
    const next = advance({ x: 0.95, y: 0.05 }, { movementX: 500, movementY: -500 }, content);
    expect(next).toEqual({ x: 1, y: 0 });
  });
});

describe("x11Button", () => {
  it("shifts DOM buttons onto X11's 1-based numbering", () => {
    expect(x11Button(0)).toBe(1); // left
    expect(x11Button(1)).toBe(2); // middle
    expect(x11Button(2)).toBe(3); // right
  });
});
