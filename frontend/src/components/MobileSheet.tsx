"use client";
import {
  animate,
  motion,
  useDragControls,
  useMotionValue,
} from "framer-motion";
import { useEffect, useRef, useState } from "react";

// How much of a closed sheet shows: the handle and the panel's header
const PEEK = 72;

// A bottom sheet for phones. It starts closed, so the map stays visible, and
// it moves only by its handle, so the lists inside can scroll and be dragged.
export default function MobileSheet({
  children,
}: {
  children: React.ReactNode;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const controls = useDragControls();
  const y = useMotionValue(0);
  const [closedY, setClosedY] = useState(0);
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  const dragged = useRef(false);

  // The closed position follows the sheet's height as its content changes
  useEffect(() => {
    const sheet = sheetRef.current!;
    const observer = new ResizeObserver(() => {
      const closed = Math.max(0, sheet.offsetHeight - PEEK);
      setClosedY(closed);
      if (!openRef.current) y.set(closed);
    });
    observer.observe(sheet);
    return () => observer.disconnect();
  }, [y]);

  const snap = (next: boolean) => {
    openRef.current = next;
    setOpen(next);
    animate(y, next ? 0 : closedY, {
      type: "spring",
      stiffness: 300,
      damping: 30,
    });
  };

  return (
    <motion.div
      ref={sheetRef}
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
