"use client";

/* eslint-disable @next/next/no-img-element -- Attachment previews use private signed URLs. */

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactEventHandler,
} from "react";
import { cn } from "@/utils";

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 6;
const STEP = 1.5;
const DOUBLE_TAP_MS = 300;
const SWIPE_PX = 60;

export interface ZoomableImageHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
}

interface View {
  scale: number;
  x: number;
  y: number;
}

const START: View = { scale: 1, x: 0, y: 0 };

function clampScale(scale: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

/**
 * A picture that zooms: wheel or pinch zooms at the pointer, a double click or
 * double tap switches between the whole picture and a close look, and a zoomed
 * picture is dragged around. Not zoomed, a sideways swipe asks for the next or
 * previous file.
 */
export const ZoomableImage = forwardRef<
  ZoomableImageHandle,
  {
    src: string;
    alt: string;
    className?: string;
    onError?: ReactEventHandler<HTMLImageElement>;
    onScaleChange?: (scale: number) => void;
    onSwipe?: (direction: 1 | -1) => void;
  }
>(function ZoomableImage({ src, alt, className, onError, onScaleChange, onSwipe }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [view, setView] = useState<View>(START);
  const [moving, setMoving] = useState(false);
  const viewRef = useRef(view);
  viewRef.current = view;

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    startView: View;
    pinchDistance?: number;
    pinchMid?: { x: number; y: number };
    moved: boolean;
  } | null>(null);
  const lastTap = useRef(0);

  /** Keeps the zoomed picture over the box: no empty strip opens at an edge. */
  const bound = useCallback((next: View): View => {
    const scale = clampScale(next.scale);
    const boxEl = box.current;
    const img = image.current;
    if (!boxEl || !img || scale === 1) return { scale, x: 0, y: 0 };
    const maxX = Math.max(0, (img.offsetWidth * scale - boxEl.clientWidth) / 2);
    const maxY = Math.max(0, (img.offsetHeight * scale - boxEl.clientHeight) / 2);
    return {
      scale,
      x: Math.min(maxX, Math.max(-maxX, next.x)),
      y: Math.min(maxY, Math.max(-maxY, next.y)),
    };
  }, []);

  /** A point in the box, measured from its middle (where the picture's middle sits). */
  const fromCentre = useCallback((clientX: number, clientY: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 };
  }, []);

  /** Zooms to `scale` keeping the point `at` (from the middle) where it is. */
  const zoomTo = useCallback(
    (scale: number, at = { x: 0, y: 0 }, from: View = viewRef.current) => {
      const target = clampScale(scale);
      const ratio = target / from.scale;
      setView(
        bound({
          scale: target,
          x: at.x - (at.x - from.x) * ratio,
          y: at.y - (at.y - from.y) * ratio,
        })
      );
    },
    [bound]
  );

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => zoomTo(viewRef.current.scale * STEP),
      zoomOut: () => zoomTo(viewRef.current.scale / STEP),
      reset: () => setView(START),
    }),
    [zoomTo]
  );

  useEffect(() => {
    onScaleChange?.(view.scale);
  }, [view.scale, onScaleChange]);

  // React's onWheel is passive, so the page would scroll too: listen directly.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002));
      zoomTo(viewRef.current.scale * factor, fromCentre(event.clientX, event.clientY));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomTo, fromCentre]);

  // The window changed size: keep the picture inside the new bounds.
  useEffect(() => {
    const onResize = () => setView((current) => bound(current));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [bound]);

  const pinchState = () => {
    const [a, b] = [...pointers.current.values()];
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  };

  return (
    <div
      ref={box}
      className={cn(
        "relative flex size-full touch-none select-none items-center justify-center overflow-hidden",
        view.scale > 1 ? (moving ? "cursor-grabbing" : "cursor-grab") : "cursor-zoom-in",
        className
      )}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.current.size === 1) {
          gesture.current = {
            startX: event.clientX,
            startY: event.clientY,
            startTime: performance.now(),
            startView: viewRef.current,
            moved: false,
          };
        } else if (pointers.current.size === 2 && gesture.current) {
          const { distance, mid } = pinchState();
          gesture.current = {
            ...gesture.current,
            startView: viewRef.current,
            pinchDistance: distance,
            pinchMid: fromCentre(mid.x, mid.y),
            moved: true,
          };
        }
        setMoving(true);
      }}
      onPointerMove={(event) => {
        if (!pointers.current.has(event.pointerId) || !gesture.current) return;
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const g = gesture.current;
        if (pointers.current.size >= 2 && g.pinchDistance && g.pinchMid) {
          const { distance, mid } = pinchState();
          const now = fromCentre(mid.x, mid.y);
          const scale = clampScale(g.startView.scale * (distance / g.pinchDistance));
          const ratio = scale / g.startView.scale;
          setView(
            bound({
              scale,
              x: now.x - (g.pinchMid.x - g.startView.x) * ratio,
              y: now.y - (g.pinchMid.y - g.startView.y) * ratio,
            })
          );
          return;
        }
        const dx = event.clientX - g.startX;
        const dy = event.clientY - g.startY;
        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) g.moved = true;
        if (g.startView.scale > 1) {
          setView(bound({ ...g.startView, x: g.startView.x + dx, y: g.startView.y + dy }));
        }
      }}
      onPointerUp={(event) => {
        pointers.current.delete(event.pointerId);
        const g = gesture.current;
        if (pointers.current.size > 0) {
          // One finger of a pinch lifted: the other carries on as a drag.
          const [rest] = [...pointers.current.values()];
          if (g) {
            gesture.current = {
              startX: rest.x,
              startY: rest.y,
              startTime: g.startTime,
              startView: viewRef.current,
              moved: true,
            };
          }
          return;
        }
        setMoving(false);
        gesture.current = null;
        if (!g) return;
        const dx = event.clientX - g.startX;
        const dy = event.clientY - g.startY;
        if (!g.moved) {
          const now = performance.now();
          if (now - lastTap.current < DOUBLE_TAP_MS) {
            lastTap.current = 0;
            if (viewRef.current.scale > 1) setView(START);
            else zoomTo(2.5, fromCentre(event.clientX, event.clientY), START);
          } else {
            lastTap.current = now;
          }
          return;
        }
        if (
          g.startView.scale === 1 &&
          Math.abs(dx) > SWIPE_PX &&
          Math.abs(dx) > Math.abs(dy) * 1.5
        ) {
          onSwipe?.(dx < 0 ? 1 : -1);
        }
      }}
      onPointerCancel={(event) => {
        pointers.current.delete(event.pointerId);
        if (pointers.current.size === 0) {
          gesture.current = null;
          setMoving(false);
        }
      }}
    >
      <img
        ref={image}
        src={src}
        alt={alt}
        draggable={false}
        decoding="async"
        onError={onError}
        className="max-h-full max-w-full object-contain will-change-transform motion-safe:transition-transform motion-safe:duration-150 data-[moving=true]:transition-none"
        data-moving={moving}
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
      />
    </div>
  );
});
