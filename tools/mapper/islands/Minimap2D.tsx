import { useEffect, useRef } from "preact/hooks";
import type { Signal } from "@preact/signals";
import type { IplInstance, SplinePath, Vec3 } from "@/lib/types.ts";

interface Minimap2DProps {
  instances: Signal<IplInstance[]>;
  splines: Signal<SplinePath[]>;
  cameraLive: Signal<{ pos: Vec3; target: Vec3 }>;
  onJump: (target: Vec3) => void;
}

const MIN_X = -1600;
const MAX_X = 1800;
const MIN_Y = -1400;
const MAX_Y = 1400;

export default function Minimap2D(props: Minimap2DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const toCanvas = (
    x: number,
    y: number,
    w: number,
    h: number,
  ): [number, number] => {
    const cx = ((x - MIN_X) / (MAX_X - MIN_X)) * w;
    const cy = (1 - (y - MIN_Y) / (MAX_Y - MIN_Y)) * h;
    return [cx, cy];
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = "#0e131a";
    ctx.fillRect(0, 0, w, h);

    // Subtle grid
    ctx.strokeStyle = "#1c2430";
    ctx.lineWidth = 1;
    for (let x = -1500; x <= 1500; x += 500) {
      const [px] = toCanvas(x, 0, w, h);
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    }
    for (let y = -1000; y <= 1000; y += 500) {
      const [, py] = toCanvas(0, y, w, h);
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
      ctx.stroke();
    }

    // Instances
    for (const inst of props.instances.value) {
      const [px, py] = toCanvas(inst.pos[0], inst.pos[1], w, h);
      if (inst.diffStatus === "added") ctx.fillStyle = "#2ea043";
      else if (inst.diffStatus === "removed") ctx.fillStyle = "#f85149";
      else if (inst.diffStatus === "moved" || inst.diffStatus === "changed") {
        ctx.fillStyle = "#d29922";
      } else if (!inst.hasDff || (!inst.isLod && !inst.hasCol)) {
        ctx.fillStyle = "#f85149";
      } else {
        ctx.fillStyle = inst.isLod ? "#6e56cf" : "#5b708b";
      }
      ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
    }

    // Splines
    for (const sp of props.splines.value) {
      if (sp.points.length < 2) continue;
      ctx.strokeStyle = sp.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      sp.points.forEach((p, idx) => {
        const [px, py] = toCanvas(p[0], p[1], w, h);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    // Camera live marker
    const live = props.cameraLive.value;
    const [tx, ty] = toCanvas(live.target[0], live.target[1], w, h);
    const [cx, cy] = toCanvas(live.pos[0], live.pos[1], w, h);
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(tx, ty, 3, 0, Math.PI * 2);
    ctx.fill();
  }, [props.instances.value, props.splines.value, props.cameraLive.value]);

  const onClick = (e: MouseEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const u = (e.clientX - rect.left) / rect.width;
    const v = 1 - (e.clientY - rect.top) / rect.height;
    const wx = MIN_X + u * (MAX_X - MIN_X);
    const wy = MIN_Y + v * (MAX_Y - MIN_Y);
    props.onJump([wx, wy, props.cameraLive.value.target[2]]);
  };

  return (
    <figure class="border border-[#27313f] rounded overflow-hidden bg-[#0e131a]">
      <canvas
        ref={canvasRef}
        width={220}
        height={180}
        onClick={onClick}
        class="block w-full h-auto cursor-crosshair"
        title="Click minimap to jump camera"
      />
      <figcaption class="px-2 py-1 text-[10px] text-[#6e7b8c] flex justify-between mono">
        <span>2D Top-Down</span>
        <span>Click to jump</span>
      </figcaption>
    </figure>
  );
}
