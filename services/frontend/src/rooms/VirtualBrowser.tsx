import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react";
import { Lock, MousePointer2 } from "lucide-react";
import type { RemoteCursor } from "../data/types";
import CursorLayer from "./CursorLayer";
import { advance, containRect, toStreamPoint, x11Button } from "./pointer";
import type { Size, StreamPoint } from "./pointer";
import { isReservedByPage, keysymFor } from "./keysym";

// The virtual browser: the stream, plus the invisible surface that captures input
// for it.
//
// A <video> shows what the remote browser is doing. A transparent <canvas> sits
// exactly on top and is what the user actually clicks and types into — the video
// itself is inert. Every event is translated into stream coordinates (0..1) or an
// X11 keysym before it leaves this component, so what goes out is already in the
// form the Neko container's input injector wants and carries no trace of this
// window's size.
//
// Deliberately NOT an iframe: an iframe's contents cannot be instrumented from
// outside, so there would be nowhere to capture the input the room needs to share.

/** One input to replay inside the remote browser. */
export type BrowserInput =
  | { type: "mousemove"; x: number; y: number }
  | { type: "mousedown" | "mouseup"; x: number; y: number; button: number }
  | { type: "wheel"; x: number; y: number; deltaX: number; deltaY: number }
  | { type: "keydown" | "keyup"; keysym: number };

interface VirtualBrowserProps {
  /** The WebRTC stream, once Dev 2's orchestrator negotiates one. */
  stream?: MediaStream | null;
  /** A plain video URL — used to develop and demonstrate the overlay today. */
  src?: string;
  /** False for spectators: the capture surface stops accepting input. */
  canControl: boolean;
  /** Input bound for the remote browser. */
  onInput?: (input: BrowserInput) => void;
  /** Local pointer position, for broadcasting to the room. */
  onPointer?: (point: StreamPoint) => void;
  /** Everyone else's pointers. */
  cursors?: RemoteCursor[];
}

export default function VirtualBrowser({
  stream = null,
  src,
  canControl,
  onInput,
  onPointer,
  cursors = [],
}: VirtualBrowserProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const surfaceRef = useRef<HTMLCanvasElement>(null);

  /** Size of the frame in CSS pixels, tracked so cursors land in the right place. */
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  /** The stream's own pixel size, known once metadata arrives. */
  const [intrinsic, setIntrinsic] = useState<Size>({ width: 0, height: 0 });
  const [locked, setLocked] = useState(false);
  /** Where the pointer-locked cursor is; the browser stops reporting positions. */
  const lockedPoint = useRef<StreamPoint>({ x: 0.5, y: 0.5 });

  // Attach the MediaStream imperatively: srcObject is not a content attribute
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    return () => {
      video.srcObject = null;
    };
  }, [stream]);

  // The frame's size in CSS pixels, which every coordinate here is relative to.
  //
  // Measured directly rather than only observed: a ResizeObserver reports
  // *changes*, so on its own it leaves the overlay at 0x0 until something moves —
  // and in embedded viewers that never deliver observer callbacks, forever.
  // Without a size the cursor layer draws nothing and pointer lock cannot move.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    const measure = () => {
      const { width, height } = frame.getBoundingClientRect();
      setBox((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };

    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Pointer lock is released by the browser too (Escape, losing focus)
  useEffect(() => {
    const onChange = () => setLocked(document.pointerLockElement === surfaceRef.current);
    document.addEventListener("pointerlockchange", onChange);
    return () => document.removeEventListener("pointerlockchange", onChange);
  }, []);

  // Releasing control mid-session must also release the pointer
  useEffect(() => {
    if (!canControl && document.pointerLockElement === surfaceRef.current) {
      document.exitPointerLock();
    }
  }, [canControl]);

  const emitPoint = useCallback(
    (point: StreamPoint) => {
      onPointer?.(point);
      onInput?.({ type: "mousemove", x: point.x, y: point.y });
    },
    [onInput, onPointer],
  );

  /** Stream coordinates for an event, honouring pointer lock. */
  const pointFor = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement> | ReactWheelEvent<HTMLCanvasElement>): StreamPoint | null => {
      if (locked) return lockedPoint.current;
      const frame = frameRef.current;
      if (!frame) return null;
      return toStreamPoint(event, frame.getBoundingClientRect(), intrinsic);
    },
    [intrinsic, locked],
  );

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!canControl) return;

    if (locked) {
      const content = containRect(box, intrinsic);
      lockedPoint.current = advance(lockedPoint.current, event.nativeEvent, content);
      emitPoint(lockedPoint.current);
      return;
    }

    const point = toStreamPoint(event, event.currentTarget.getBoundingClientRect(), intrinsic);
    if (point) emitPoint(point);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!canControl) return;
    // Keyboard events only reach a focused element
    event.currentTarget.focus();
    const point = pointFor(event);
    if (!point) return;
    event.preventDefault();
    onInput?.({ type: "mousedown", x: point.x, y: point.y, button: x11Button(event.button) });
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!canControl) return;
    const point = pointFor(event);
    if (!point) return;
    event.preventDefault();
    onInput?.({ type: "mouseup", x: point.x, y: point.y, button: x11Button(event.button) });
  };

  const handleWheel = (event: ReactWheelEvent<HTMLCanvasElement>) => {
    if (!canControl) return;
    const point = pointFor(event);
    if (!point) return;
    event.preventDefault();
    onInput?.({
      type: "wheel",
      x: point.x,
      y: point.y,
      deltaX: event.deltaX,
      deltaY: event.deltaY,
    });
  };

  const handleKey = (type: "keydown" | "keyup") => (event: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (!canControl) return;
    if (isReservedByPage(event)) return;
    const keysym = keysymFor(event);
    if (keysym === null) return;
    // Stop Tab walking focus away and space scrolling the page behind
    event.preventDefault();
    onInput?.({ type, keysym });
  };

  const requestLock = () => {
    surfaceRef.current?.requestPointerLock();
  };

  // The canvas is a capture surface, not a picture: it stays transparent and
  // only ever needs to match the frame's size.
  const surfaceStyle: CSSProperties = { touchAction: "none" };

  return (
    <div
      ref={frameRef}
      className="relative aspect-video min-h-96 w-full min-w-0 overflow-hidden rounded-2xl rounded-tl-none bg-secondary lg:aspect-auto lg:min-h-0 lg:flex-1"
    >
      <video
        ref={videoRef}
        {...(src ? { src } : {})}
        autoPlay
        playsInline
        muted={false}
        className="h-full w-full object-contain"
        onLoadedMetadata={(event) =>
          setIntrinsic({
            width: event.currentTarget.videoWidth,
            height: event.currentTarget.videoHeight,
          })
        }
      />

      {/* The capture surface. Spectators get no focus stop and no events. */}
      <canvas
        ref={surfaceRef}
        width={Math.max(1, Math.round(box.width))}
        height={Math.max(1, Math.round(box.height))}
        tabIndex={canControl ? 0 : -1}
        aria-label={
          canControl
            ? "Virtual browser — click to control, then type as usual"
            : "Virtual browser — you are watching"
        }
        role="application"
        style={surfaceStyle}
        className={`absolute inset-0 h-full w-full outline-none ${
          canControl
            ? "cursor-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60"
            : "pointer-events-none"
        }`}
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onKeyDown={handleKey("keydown")}
        onKeyUp={handleKey("keyup")}
        onContextMenu={(event) => event.preventDefault()}
      />

      <CursorLayer cursors={cursors} box={box} intrinsic={intrinsic} />

      {/* Your own pointer, drawn by us: the native cursor is hidden so it cannot
          drift out of sync with what the remote browser believes. */}
      {canControl && (
        <button
          type="button"
          onClick={requestLock}
          className="absolute bottom-3 end-3 inline-flex items-center gap-1.5 rounded-lg bg-secondary/80 px-2.5 py-1.5 text-xs font-medium text-white/90 backdrop-blur transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-white/70"
        >
          {locked ? <Lock className="size-3.5" aria-hidden="true" /> : <MousePointer2 className="size-3.5" aria-hidden="true" />}
          {locked ? "Pointer locked — press Escape to release" : "Lock pointer"}
        </button>
      )}
    </div>
  );
}
