import { beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import VirtualBrowser from "./VirtualBrowser";
import type { BrowserInput } from "./VirtualBrowser";

// The capture surface is where the room's two hardest rules meet: input has to
// come out in stream coordinates, and a spectator's input must not come out at all.

const BOX = { left: 0, top: 0, width: 1280, height: 720 };

beforeAll(() => {
  // jsdom has no layout engine, so the overlay is told what size it is
  class StubResizeObserver implements ResizeObserver {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element) {
      this.callback(
        [{ target, contentRect: BOX } as unknown as ResizeObserverEntry],
        this as unknown as ResizeObserver,
      );
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", StubResizeObserver);

  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return { ...BOX, right: BOX.width, bottom: BOX.height, x: 0, y: 0, toJSON: () => BOX } as DOMRect;
  };
  // Only used by the pointer-lock button
  Element.prototype.requestPointerLock = vi.fn();
});

function renderBrowser(canControl: boolean) {
  const inputs: BrowserInput[] = [];
  render(
    <VirtualBrowser
      canControl={canControl}
      onInput={(input) => inputs.push(input)}
      cursors={[]}
    />,
  );
  const surface = document.querySelector("canvas")!;
  return { inputs, surface };
}

describe("a controller", () => {
  it("reports clicks in stream coordinates, not window pixels", () => {
    const { inputs, surface } = renderBrowser(true);

    fireEvent.pointerDown(surface, { clientX: 640, clientY: 360, button: 0 });

    expect(inputs).toContainEqual({ type: "mousedown", x: 0.5, y: 0.5, button: 1 });
  });

  it("maps the right mouse button onto X11's numbering", () => {
    const { inputs, surface } = renderBrowser(true);

    fireEvent.pointerDown(surface, { clientX: 0, clientY: 0, button: 2 });

    expect(inputs).toContainEqual({ type: "mousedown", x: 0, y: 0, button: 3 });
  });

  it("sends keystrokes as keysyms", () => {
    const { inputs, surface } = renderBrowser(true);

    fireEvent.keyDown(surface, { key: "a", code: "KeyA" });
    fireEvent.keyUp(surface, { key: "a", code: "KeyA" });
    fireEvent.keyDown(surface, { key: "Enter", code: "Enter" });

    expect(inputs).toEqual([
      { type: "keydown", keysym: 0x61 },
      { type: "keyup", keysym: 0x61 },
      { type: "keydown", keysym: 0xff0d },
    ]);
  });

  it("keeps Escape for the page, so pointer lock stays escapable", () => {
    const { inputs, surface } = renderBrowser(true);

    fireEvent.keyDown(surface, { key: "Escape", code: "Escape" });

    expect(inputs).toHaveLength(0);
  });

  it("reports scrolling at the pointer", () => {
    const { inputs, surface } = renderBrowser(true);

    fireEvent.wheel(surface, { clientX: 640, clientY: 360, deltaX: 0, deltaY: 120 });

    expect(inputs).toContainEqual({ type: "wheel", x: 0.5, y: 0.5, deltaX: 0, deltaY: 120 });
  });

  it("can take the keyboard focus", () => {
    const { surface } = renderBrowser(true);
    expect(surface.tabIndex).toBe(0);
  });
});

describe("a spectator", () => {
  it("sends nothing, however much they click and type", () => {
    const { inputs, surface } = renderBrowser(false);

    fireEvent.pointerDown(surface, { clientX: 640, clientY: 360, button: 0 });
    fireEvent.pointerMove(surface, { clientX: 100, clientY: 100 });
    fireEvent.keyDown(surface, { key: "a", code: "KeyA" });
    fireEvent.wheel(surface, { clientX: 640, clientY: 360, deltaY: 120 });

    expect(inputs).toHaveLength(0);
  });

  it("is not a focus stop and takes no pointer events at all", () => {
    const { surface } = renderBrowser(false);
    expect(surface.tabIndex).toBe(-1);
    expect(surface.className).toContain("pointer-events-none");
  });

  it("is not offered the pointer lock", () => {
    renderBrowser(false);
    expect(screen.queryByText(/Lock pointer/)).not.toBeInTheDocument();
  });
});

describe("the stream element", () => {
  it("is a video, never an iframe — an iframe could not be instrumented", () => {
    renderBrowser(true);
    expect(document.querySelector("video")).toBeInTheDocument();
    expect(document.querySelector("iframe")).not.toBeInTheDocument();
  });
});
