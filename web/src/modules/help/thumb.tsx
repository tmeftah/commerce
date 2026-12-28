import { useLayoutEffect, useRef, useState } from "react";
import { DEMOS } from "./demo";
import { STAGE } from "./demo/player";
import type { DemoId } from "./types";

/** The example as a still picture, at the step given. */
export function DemoThumb({ id, at = 1 }: { id: DemoId; at?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const el = box.current!;
    const o = new ResizeObserver(() => setScale(el.clientWidth / STAGE.w));
    setScale(el.clientWidth / STAGE.w);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const demo = DEMOS[id];
  return (
    <div ref={box} aria-hidden inert className="relative overflow-hidden bg-bg" style={{ aspectRatio: `${STAGE.w} / ${STAGE.h * 0.82}` }}>
      <div className="pointer-events-none absolute left-0 top-0 origin-top-left select-none" style={{ width: STAGE.w, height: STAGE.h, transform: `scale(${scale})` }}>
        {demo.view({ n: at, typed: (i) => (i < at ? demo.steps[i]?.type ?? "" : "") })}
      </div>
    </div>
  );
}
