import { useEffect, useRef, useState, type RefObject } from "react";
import gsap from "gsap";

export type OverlayMotionVariant = "modal" | "drawer" | "popover" | "toast";

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Viewport-tailored mount entrance animation using gsap.matchMedia().
 * Uses lighter lift and faster timing on touch viewports while respecting reduced motion.
 */
export function useEnterAnimation<T extends HTMLElement>(
  ref: RefObject<T | null>,
  options: { y?: number; duration?: number; delay?: number; key?: string } = {},
): void {
  const { y = 8, duration = 0.24, delay = 0, key } = options;

  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || typeof gsap.matchMedia !== "function") return;
    const mm = gsap.matchMedia();
    mm.add(
      {
        isMobile: "(max-width: 767px) and (prefers-reduced-motion: no-preference)",
        isTablet: "(min-width: 768px) and (max-width: 1024px) and (prefers-reduced-motion: no-preference)",
        isDesktop: "(min-width: 1025px) and (prefers-reduced-motion: no-preference)",
      },
      (context) => {
        const { isMobile, isTablet } = context.conditions ?? {};
        const effectiveY = isMobile ? Math.min(y * 0.5, 5) : isTablet ? y * 0.75 : y;
        const effectiveDuration = isMobile ? Math.min(duration, 0.16) : isTablet ? Math.min(duration, 0.2) : duration;
        gsap.fromTo(
          el,
          { opacity: 0, y: effectiveY },
          {
            opacity: 1,
            y: 0,
            duration: effectiveDuration,
            delay: isMobile ? Math.min(delay, 0.04) : delay,
            ease: "power2.out",
            clearProps: "transform,opacity",
          },
        );
      },
      el,
    );
    return () => mm.revert();
  }, [ref, y, duration, delay, key]);
}

/**
 * Viewport-tailored stagger reveal for child lists (KPI rows, timeline items, cards).
 */
export function useStaggerChildren<T extends HTMLElement>(
  containerRef: RefObject<T | null>,
  selector = ":scope > *",
  options: { y?: number; duration?: number; stagger?: number; key?: string } = {},
): void {
  const { y = 6, duration = 0.22, stagger = 0.035, key } = options;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || prefersReducedMotion() || typeof gsap.matchMedia !== "function") return;
    const targets = container.querySelectorAll(selector);
    if (!targets.length) return;
    const mm = gsap.matchMedia();
    mm.add(
      {
        isMobile: "(max-width: 767px) and (prefers-reduced-motion: no-preference)",
        isTablet: "(min-width: 768px) and (max-width: 1024px) and (prefers-reduced-motion: no-preference)",
        isDesktop: "(min-width: 1025px) and (prefers-reduced-motion: no-preference)",
      },
      (context) => {
        const { isMobile, isTablet } = context.conditions ?? {};
        const effectiveY = isMobile ? Math.min(y * 0.5, 4) : isTablet ? y * 0.75 : y;
        const effectiveDuration = isMobile ? Math.min(duration, 0.16) : isTablet ? Math.min(duration, 0.2) : duration;
        const effectiveStagger = isMobile ? Math.min(stagger, 0.02) : isTablet ? Math.min(stagger, 0.028) : stagger;
        gsap.fromTo(
          targets,
          { opacity: 0, y: effectiveY },
          {
            opacity: 1,
            y: 0,
            duration: effectiveDuration,
            stagger: effectiveStagger,
            ease: "power2.out",
            clearProps: "transform,opacity",
          },
        );
      },
      container,
    );
    return () => mm.revert();
  }, [containerRef, selector, y, duration, stagger, key]);
}

/**
 * Viewport-tailored entrance animation for modals, drawers (bottom sheet on mobile), popovers, and toasts.
 */
export function useOverlayAnimation<T extends HTMLElement>(
  ref: RefObject<T | null>,
  open: boolean,
  variant: OverlayMotionVariant,
): void {
  useEffect(() => {
    const el = ref.current;
    if (!open || !el || prefersReducedMotion() || typeof gsap.matchMedia !== "function") return;
    const mm = gsap.matchMedia();
    mm.add(
      {
        isMobile: "(max-width: 767px) and (prefers-reduced-motion: no-preference)",
        isTablet: "(min-width: 768px) and (max-width: 1024px) and (prefers-reduced-motion: no-preference)",
        isDesktop: "(min-width: 1025px) and (prefers-reduced-motion: no-preference)",
      },
      (context) => {
        const { isMobile, isTablet } = context.conditions ?? {};
        const fromVars =
          variant === "drawer"
            ? isMobile
              ? { opacity: 0.9, y: 36 }
              : isTablet
                ? { opacity: 0.8, x: 20 }
                : { opacity: 0.7, x: 28 }
            : variant === "popover"
              ? { opacity: 0, y: isMobile ? -4 : -6, scale: 0.98 }
              : variant === "toast"
                ? { opacity: 0, y: isMobile ? -8 : 10, scale: 0.98 }
                : { opacity: 0, y: isMobile ? 16 : 10, scale: isMobile ? 0.99 : 0.97 };

        const duration =
          variant === "popover"
            ? isMobile ? 0.14 : 0.16
            : isMobile ? 0.2 : 0.22;

        gsap.fromTo(el, fromVars, {
          opacity: 1,
          x: 0,
          y: 0,
          scale: 1,
          duration,
          ease: isMobile && variant === "drawer" ? "power3.out" : "power2.out",
          clearProps: "transform,opacity",
        });
      },
      el,
    );
    return () => mm.revert();
  }, [ref, open, variant]);
}

/**
 * GSAP sliding underline indicator for horizontal tab bars using gsap.matchMedia().
 * Moves smoothly to the active tab and keeps it scrolled into view on touch rails.
 */
export function useTabIndicator(
  listRef: RefObject<HTMLDivElement | null>,
  indicatorRef: RefObject<HTMLSpanElement | null>,
  activeKey: string,
): void {
  const initializedRef = useRef(false);

  useEffect(() => {
    const list = listRef.current;
    const indicator = indicatorRef.current;
    if (!list || !indicator) return;

    const update = (animate: boolean) => {
      const activeBtn = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (!activeBtn) {
        indicator.style.opacity = "0";
        return;
      }
      const x = activeBtn.offsetLeft;
      const width = activeBtn.offsetWidth;
      if (!animate || prefersReducedMotion() || typeof gsap.matchMedia !== "function") {
        indicator.style.opacity = "1";
        indicator.style.width = `${width}px`;
        indicator.style.transform = `translateX(${x}px)`;
        return;
      }
      const isMobile = typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
      gsap.to(indicator, {
        opacity: 1,
        width,
        x,
        duration: isMobile ? 0.18 : 0.24,
        ease: "power2.out",
      });
    };

    update(initializedRef.current);
    if (initializedRef.current && !prefersReducedMotion()) {
      const activeBtn = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      activeBtn?.scrollIntoView?.({ behavior: "smooth", block: "nearest", inline: "center" });
    }
    initializedRef.current = true;

    const onResize = () => update(false);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      gsap.killTweensOf(indicator);
    };
  }, [listRef, indicatorRef, activeKey]);
}

/**
 * Subtle GSAP breathing pulse for loading skeletons, respecting prefers-reduced-motion.
 */
export function useSkeletonPulse<T extends HTMLElement>(ref: RefObject<T | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || typeof gsap.matchMedia !== "function") return;
    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.fromTo(
        el,
        { opacity: 0.55 },
        { opacity: 1, duration: 0.85, repeat: -1, yoyo: true, ease: "sine.inOut" },
      );
    }, el);
    return () => mm.revert();
  }, [ref]);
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
