import { useEffect, useState, type RefObject } from "react";
import gsap from "gsap";

export type OverlayMotionVariant = "modal" | "drawer" | "popover" | "toast";

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Subtle mount entrance animation (fade + gentle lift) with deterministic GSAP cleanup.
 */
export function useEnterAnimation<T extends HTMLElement>(
  ref: RefObject<T | null>,
  options: { y?: number; duration?: number; delay?: number; key?: string } = {},
): void {
  const { y = 8, duration = 0.24, delay = 0, key } = options;

  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        el,
        { opacity: 0, y },
        { opacity: 1, y: 0, duration, delay, ease: "power2.out", clearProps: "transform,opacity" },
      );
    }, el);
    return () => ctx.revert();
  }, [ref, y, duration, delay, key]);
}

/**
 * Subtle stagger reveal for child lists (KPI rows, timeline items, menu entries).
 */
export function useStaggerChildren<T extends HTMLElement>(
  containerRef: RefObject<T | null>,
  selector = ":scope > *",
  options: { y?: number; duration?: number; stagger?: number; key?: string } = {},
): void {
  const { y = 6, duration = 0.22, stagger = 0.035, key } = options;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || prefersReducedMotion()) return;
    const targets = container.querySelectorAll(selector);
    if (!targets.length) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        targets,
        { opacity: 0, y },
        { opacity: 1, y: 0, duration, stagger, ease: "power2.out", clearProps: "transform,opacity" },
      );
    }, container);
    return () => ctx.revert();
  }, [containerRef, selector, y, duration, stagger, key]);
}

/**
 * Crisp entrance micro-animation for modals, right drawers, popovers, and toasts.
 */
export function useOverlayAnimation<T extends HTMLElement>(
  ref: RefObject<T | null>,
  open: boolean,
  variant: OverlayMotionVariant,
): void {
  useEffect(() => {
    const el = ref.current;
    if (!open || !el || prefersReducedMotion()) return;
    const fromVars =
      variant === "drawer"
        ? { opacity: 0.7, x: 28 }
        : variant === "popover"
          ? { opacity: 0, y: -6, scale: 0.98 }
          : variant === "toast"
            ? { opacity: 0, y: 10, scale: 0.98 }
            : { opacity: 0, y: 10, scale: 0.97 };

    const ctx = gsap.context(() => {
      gsap.fromTo(el, fromVars, {
        opacity: 1,
        x: 0,
        y: 0,
        scale: 1,
        duration: variant === "popover" ? 0.16 : 0.22,
        ease: "power2.out",
        clearProps: "transform,opacity",
      });
    }, el);
    return () => ctx.revert();
  }, [ref, open, variant]);
}

/**
 * Smooth numeric micro-tween for live KPI figures. Returns target immediately under reduced motion / SSR.
 */
export function useCountUp(target: number | string, duration = 0.45): number | string {
  const isNumeric = typeof target === "number" && Number.isFinite(target);
  const [display, setDisplay] = useState<number>(() => (isNumeric ? target : 0));

  useEffect(() => {
    if (!isNumeric) return;
    if (prefersReducedMotion()) {
      setDisplay(target);
      return;
    }
    const obj = { val: display };
    const tween = gsap.to(obj, {
      val: target,
      duration,
      ease: "power2.out",
      onUpdate: () => setDisplay(Math.round(obj.val)),
    });
    return () => {
      tween.kill();
    };
    // Intentionally animate from current displayed value only when target/duration changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, isNumeric, duration]);

  return isNumeric ? display : target;
}
