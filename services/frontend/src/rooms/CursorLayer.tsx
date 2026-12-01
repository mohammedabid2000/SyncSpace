import { useEffect, useState } from "react";
import { MousePointer2 } from "lucide-react";
import type { RemoteCursor } from "../data/types";
import { toBoxOffset } from "./pointer";
import type { Size } from "./pointer";

// Other people's pointers, drawn over the stream.
//
// Positions arrive as 0..1 pairs so they are independent of everyone's window
// size, and are mapped back to this box's pixels here. The layer never takes
// pointer events — it sits above the capture surface and must not block it.

/** A cursor that has not moved for this long dims, before the room prunes it. */
const FADE_AFTER_MS = 2_000;

/** A stable colour per person, so the same name keeps the same cursor colour. */
function colorFor(name: string): string {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) % 360;
  }
  return `hsl(${hash} 70% 45%)`;
}

interface CursorLayerProps {
  cursors: RemoteCursor[];
  /** Size of the box the stream is drawn in, in CSS pixels. */
  box: Size;
  /** The stream's own pixel size, for the letterbox offset. */
  intrinsic: Size;
}

export default function CursorLayer({ cursors, box, intrinsic }: CursorLayerProps) {
  // Cursors dim as they go idle, which needs the clock to advance even when no
  // events arrive. Reading the clock belongs in an effect, not in render, so a
  // slow tick carries it in. 0 means "not ticked yet": everything looks fresh.
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1_000);
    return () => clearInterval(timer);
  }, []);

  if (box.width <= 0) return null;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {cursors.map((cursor) => {
        const { left, top } = toBoxOffset(cursor, box, intrinsic);
        const idle = now > 0 && now - cursor.at > FADE_AFTER_MS;
        const color = colorFor(cursor.name);
        return (
          <div
            key={cursor.name}
            className="absolute flex items-start gap-1 transition-opacity duration-500"
            style={{ left: `${left}px`, top: `${top}px`, opacity: idle ? 0.35 : 1 }}
          >
            <MousePointer2
              className="size-5 shrink-0 drop-shadow-[0_1px_2px_rgb(0_0_0/45%)]"
              style={{ color, fill: color }}
            />
            <span
              className="mt-3.5 max-w-28 truncate rounded px-1.5 py-0.5 text-[11px] font-medium text-white"
              style={{ backgroundColor: color }}
            >
              {cursor.name}
            </span>
          </div>
        );
      })}
    </div>
  );
}
