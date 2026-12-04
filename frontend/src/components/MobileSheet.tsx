"use client";
import {
  animate,
  motion,
  useDragControls,
  useMotionValue,
} from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

// How much of a closed sheet shows: the handle and the panel's header
const PEEK = 72;

// A bottom sheet for phones. It starts closed so the map stays visible, or
// open when its content is what the user acts on first. It moves only by its
// handle, so the lists inside can scroll and be dragged.
export default function MobileSheet({
  children,
  startOpen = false,
}: {
  children: React.ReactNode;
  startOpen?: boolean;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const controls = useDragControls();
  const y = useMotionValue(0);
  const [closedY, setClosedY] = useState(0);
  const [open, setOpen] = useState(startOpen);
  const openRef = useRef(open);
  const dragged = useRef(false);

  // A closed sheet is closed before its first paint, and the closed position
  // then follows its height as its content changes
  useLayoutEffect(() => {
    const sheet = sheetRef.current!;
    const close = () => {
      const closed = Math.max(0, sheet.offsetHeight - PEEK);
      setClosedY(closed);
      if (openRef.current) return;
      y.set(closed);
      // framer writes y on its next frame; write the same value now
      sheet.style.transform = `translateY(${closed}px)`;
    };
    close();
    const observer = new ResizeObserver(close);
    observer.observe(sheet);
    return () => observer.disconnect();
  }, [y]);

  // Lifts the map's logo and attribution above the closed sheet (Map.css)
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--sheet-peek", `${PEEK}px`);
    return () => {
      root.removeProperty("--sheet-peek");
    };
  }, []);

  const snap = (next: boolean) => {
    openRef.current = next;
    setOpen(next);
    const target = next ? 0 : closedY;
    // Asked at each move, so a change to the system setting applies at once
    // (framer's useReducedMotion keeps the value it had on mount). jump,
    // unlike set, also stops a spring or drag inertia still running.
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) y.jump(target);
    else animate(y, target, { type: "spring", stiffness: 300, damping: 30 });
  };

  return (
    // The map centers places above anything marked as covering it
    <motion.div
      ref={sheetRef}
      data-covers-map=""
      // Below the place suggestions (z-30) of an input above it
      className="fixed bottom-0 inset-x-0 z-20 max-h-[75dvh] flex flex-col bg-surface rounded-t-2xl shadow-lg"
      style={{ y }}
      drag="y"
      dragControls={controls}
      dragListener={false}
      dragConstraints={{ top: 0, bottom: closedY }}
      dragElastic={0.2}
      onDragStart={() => (dragged.current = true)}
      onDragEnd={() => snap(y.get() < closedY / 2)}
    >
      <button
        type="button"
        aria-label={open ? "Collapse panel" : "Expand panel"}
        aria-expanded={open}
        className="shrink-0 w-full h-6 flex justify-center items-center cursor-grab touch-none"
        onPointerDown={(e) => {
          dragged.current = false;
          controls.start(e);
        }}
        // A drag that ends over the handle also clicks it
        onClick={() => dragged.current || snap(!open)}
      >
        <div className="w-12 h-1.5 bg-gray-300 rounded-full" />
      </button>
      {/* Tabbing into a closed sheet opens it, so the focused control shows */}
      <div
        className="flex-1 min-h-0 flex flex-col px-2 pb-2"
        onFocus={(e) => {
          if (!openRef.current && e.target.matches(":focus-visible")) {
            snap(true);
          }
        }}
      >
        {children}
      </div>
    </motion.div>
  );
}
