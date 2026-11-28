// Coordinate maths for the interactive overlay.
//
// The stream has its own pixel size (say 1280×720) and is drawn inside a box of
// whatever size the layout gives it, letterboxed to keep its aspect ratio. A click
// at CSS pixel (412, 230) therefore means nothing to the remote browser until it is
// expressed relative to the stream itself.
//
// Everything here is pure so the mapping can be tested without a DOM — see
// pointer.test.ts.

export interface Size {
  width: number;
  height: number;
}

/** Where the stream is actually painted inside its box, in CSS pixels. */
export interface ContentRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A point on the stream, 0..1 from its top-left. Resolution-independent. */
export interface StreamPoint {
  x: number;
  y: number;
}

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);

/**
 * The letterboxed rectangle `object-fit: contain` produces: the stream scaled to
 * fit, centred, with bars on the two sides that have room left over.
 *
 * Before the first frame arrives the intrinsic size is 0×0; the box itself is then
 * the best guess, which keeps the overlay usable instead of dividing by zero.
 */
export function containRect(box: Size, intrinsic: Size): ContentRect {
  if (box.width <= 0 || box.height <= 0) return { left: 0, top: 0, width: 0, height: 0 };
  if (intrinsic.width <= 0 || intrinsic.height <= 0) {
    return { left: 0, top: 0, width: box.width, height: box.height };
  }

  const scale = Math.min(box.width / intrinsic.width, box.height / intrinsic.height);
  const width = intrinsic.width * scale;
  const height = intrinsic.height * scale;
  return {
    left: (box.width - width) / 2,
    top: (box.height - height) / 2,
    width,
    height,
  };
}

/**
 * Maps a pointer event's client coordinates onto the stream.
 *
 * Returns null for a point in the letterbox bars — outside the stream there is
 * nothing meaningful to send, and clamping would pin the remote cursor to an edge
 * the user never pointed at.
 */
export function toStreamPoint(
  client: { clientX: number; clientY: number },
  boxRect: { left: number; top: number; width: number; height: number },
  intrinsic: Size,
): StreamPoint | null {
  const content = containRect(boxRect, intrinsic);
  if (content.width <= 0 || content.height <= 0) return null;

  const x = (client.clientX - boxRect.left - content.left) / content.width;
  const y = (client.clientY - boxRect.top - content.top) / content.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

/**
 * The reverse: where to draw a remote cursor, in CSS pixels inside the box.
 * Used for the cursors of other participants, which arrive as 0..1 pairs.
 */
export function toBoxOffset(point: StreamPoint, box: Size, intrinsic: Size): { left: number; top: number } {
  const content = containRect(box, intrinsic);
  return {
    left: content.left + clamp01(point.x) * content.width,
    top: content.top + clamp01(point.y) * content.height,
  };
}

/**
 * Advances a pointer-locked cursor. While the pointer is locked the browser
 * reports movement deltas instead of a position, so the overlay keeps its own
 * cursor and moves it by those deltas, stopping at the stream's edges.
 */
export function advance(
  point: StreamPoint,
  movement: { movementX: number; movementY: number },
  content: Size,
): StreamPoint {
  if (content.width <= 0 || content.height <= 0) return point;
  return {
    x: clamp01(point.x + movement.movementX / content.width),
    y: clamp01(point.y + movement.movementY / content.height),
  };
}

/** Browser `MouseEvent.button` → X11 button number. */
export function x11Button(button: number): number {
  // 0 left, 1 middle, 2 right in the DOM; 1, 2, 3 in X11
  if (button === 0) return 1;
  if (button === 1) return 2;
  if (button === 2) return 3;
  return button + 1;
}
