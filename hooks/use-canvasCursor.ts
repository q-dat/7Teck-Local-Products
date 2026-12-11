"use client";

import { useEffect, useRef } from "react";

interface Point {
  x: number;
  y: number;
}

interface Trail {
  nodes: Point[];
  followSpeed: number;
  opacity: number;
  width: number;
}

interface PointerPosition extends Point {
  active: boolean;
}

const TRAIL_COUNT = 16;
const NODE_COUNT = 42;
const MIN_FOLLOW_SPEED = 0.32;
const MAX_FOLLOW_SPEED = 0.58;
const MAX_DPR = 2;
const STOP_THRESHOLD = 0.08;

const useCanvasCursor = (
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
): void => {
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) return;

    const finePointer = window.matchMedia("(pointer: fine)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    if (!finePointer.matches || reducedMotion.matches) return;

    const context = canvas.getContext("2d", {
      alpha: true,
      desynchronized: true,
    });

    if (!context) return;

    const pointer: PointerPosition = {
      x: 0,
      y: 0,
      active: false,
    };

    let width = 0;
    let height = 0;
    let dpr = 1;
    let trails: Trail[] = [];
    let destroyed = false;
    let hue = 210;

    const createTrails = (): Trail[] => {
      return Array.from({ length: TRAIL_COUNT }, (_, index) => {
        const progress = index / Math.max(TRAIL_COUNT - 1, 1);

        return {
          followSpeed:
            MIN_FOLLOW_SPEED + progress * (MAX_FOLLOW_SPEED - MIN_FOLLOW_SPEED),
          opacity: 0.08 + progress * 0.13,
          width: 0.7 + progress * 0.45,
          nodes: Array.from({ length: NODE_COUNT }, () => ({
            x: pointer.x,
            y: pointer.y,
          })),
        };
      });
    };

    const resizeCanvas = (): void => {
      const rect = canvas.getBoundingClientRect();

      width = rect.width;
      height = rect.height;
      dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const updateTrail = (trail: Trail): boolean => {
      const nodes = trail.nodes;

      // Điểm đầu luôn trùng tuyệt đối với tọa độ con trỏ.
      nodes[0].x = pointer.x;
      nodes[0].y = pointer.y;

      let moving = false;

      for (let index = 1; index < nodes.length; index++) {
        const current = nodes[index];
        const previous = nodes[index - 1];

        const dx = previous.x - current.x;
        const dy = previous.y - current.y;

        if (Math.abs(dx) > STOP_THRESHOLD || Math.abs(dy) > STOP_THRESHOLD) {
          moving = true;
        }

        // Nội suy vị trí, không sử dụng vận tốc tích lũy.
        current.x += dx * trail.followSpeed;
        current.y += dy * trail.followSpeed;
      }

      return moving;
    };

    const drawTrail = (trail: Trail): void => {
      const nodes = trail.nodes;

      if (nodes.length < 3) return;

      context.beginPath();
      context.moveTo(nodes[0].x, nodes[0].y);

      for (let index = 1; index < nodes.length - 1; index++) {
        const current = nodes[index];
        const next = nodes[index + 1];

        const middleX = (current.x + next.x) / 2;
        const middleY = (current.y + next.y) / 2;

        context.quadraticCurveTo(current.x, current.y, middleX, middleY);
      }

      const last = nodes[nodes.length - 1];

      context.lineTo(last.x, last.y);

      context.strokeStyle = `hsla(${hue}, 75%, 65%, ${trail.opacity})`;
      context.lineWidth = trail.width;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.stroke();
    };

    const render = (): void => {
      frameRef.current = null;

      if (destroyed || document.hidden || !pointer.active) return;

      context.clearRect(0, 0, width, height);
      context.globalCompositeOperation = "lighter";

      let moving = false;

      for (const trail of trails) {
        if (updateTrail(trail)) {
          moving = true;
        }

        drawTrail(trail);
      }

      hue = (hue + 0.12) % 360;

      context.globalCompositeOperation = "source-over";

      if (moving) {
        frameRef.current = window.requestAnimationFrame(render);
      } else {
        context.clearRect(0, 0, width, height);
      }
    };

    const requestRender = (): void => {
      if (
        destroyed ||
        document.hidden ||
        frameRef.current !== null ||
        !pointer.active
      ) {
        return;
      }

      frameRef.current = window.requestAnimationFrame(render);
    };

    const handlePointerMove = (event: PointerEvent): void => {
      if (event.pointerType === "touch") return;

      const rect = canvas.getBoundingClientRect();

      if (rect.width <= 0 || rect.height <= 0) return;

      // clientX/clientY và rect đều sử dụng CSS pixel.
      // Không nhân DPR ở đây vì context đã được scale.
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.active = true;

      if (trails.length === 0) {
        trails = createTrails();
      }

      requestRender();
    };

    const handlePointerLeave = (): void => {
      pointer.active = false;

      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }

      context.clearRect(0, 0, width, height);
    };

    const handleResize = (): void => {
      resizeCanvas();

      if (pointer.active) {
        requestRender();
      }
    };

    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        if (frameRef.current !== null) {
          window.cancelAnimationFrame(frameRef.current);
          frameRef.current = null;
        }

        context.clearRect(0, 0, width, height);
      }
    };

    const handleMotionPreference = (): void => {
      if (!finePointer.matches || reducedMotion.matches) {
        if (frameRef.current !== null) {
          window.cancelAnimationFrame(frameRef.current);
          frameRef.current = null;
        }

        context.clearRect(0, 0, width, height);
        trails = [];
        pointer.active = false;
      }
    };

    resizeCanvas();

    window.addEventListener("pointermove", handlePointerMove, {
      passive: true,
    });

    window.addEventListener("pointerleave", handlePointerLeave);
    window.addEventListener("blur", handlePointerLeave);

    window.addEventListener("resize", handleResize, {
      passive: true,
    });

    document.addEventListener("visibilitychange", handleVisibilityChange);

    finePointer.addEventListener("change", handleMotionPreference);
    reducedMotion.addEventListener("change", handleMotionPreference);

    return () => {
      destroyed = true;

      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }

      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerleave", handlePointerLeave);
      window.removeEventListener("blur", handlePointerLeave);
      window.removeEventListener("resize", handleResize);

      document.removeEventListener("visibilitychange", handleVisibilityChange);

      finePointer.removeEventListener("change", handleMotionPreference);

      reducedMotion.removeEventListener("change", handleMotionPreference);

      context.clearRect(0, 0, width, height);
    };
  }, [canvasRef]);
};

export default useCanvasCursor;
