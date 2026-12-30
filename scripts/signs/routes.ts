// Route milepoints and exit numbers. Pure TypeScript: no Deno.* calls, so the
// browser sign editor can import it too.
//
// Game units are metres (1 unit = 1 m). Milepoint 0 is the route's first
// point. An exit's number is the nearest whole mile, and faces within 100 m of
// each other along a route share one exit. Exits that round to the same number
// get letters A, B, ... in order along the route.
import type { Shield, SignFace } from "./spec.ts";

export interface Route {
  id: string;
  shield: Shield;
  points: [number, number][];
}

const METRES_PER_MILE = 1609.344;
const MAX_OFFSET_M = 80;
const SAME_EXIT_M = 100;

/**
 * Distance along `route` to the point nearest `at`, and the perpendicular
 * offset from `at` to the route.
 */
export function milepoint(
  route: Route,
  at: [number, number],
): { meters: number; offset: number } {
  if (route.points.length < 2) {
    throw new Error(`${route.id}: route needs at least two points`);
  }
  let best = { meters: 0, offset: Infinity };
  let along = 0;
  for (let i = 0; i < route.points.length - 1; i++) {
    const [ax, ay] = route.points[i];
    const [bx, by] = route.points[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const segLen = Math.sqrt(len2);
    const raw = len2 === 0
      ? 0
      : ((at[0] - ax) * dx + (at[1] - ay) * dy) / len2;
    const t = Math.min(1, Math.max(0, raw));
    const offset = Math.hypot(at[0] - (ax + t * dx), at[1] - (ay + t * dy));
    if (offset < best.offset) best = { meters: along + t * segLen, offset };
    along += segLen;
  }
  return best;
}

/**
 * Exit number for every face with an `exit`: "3", "3A", ... Throws, naming the
 * face, when its route is unknown or the exit is more than 80 m from it.
 */
export function exitNumbers(
  routes: Route[],
  faces: SignFace[],
): Map<string, string> {
  const byId = new Map(routes.map((route) => [route.id, route]));
  const perRoute = new Map<string, { id: string; meters: number }[]>();
  for (const face of faces) {
    if (face.exit === undefined) continue;
    const route = byId.get(face.exit.route);
    if (route === undefined) {
      throw new Error(`${face.id}: unknown route ${face.exit.route}`);
    }
    const { meters, offset } = milepoint(route, face.exit.at);
    if (offset > MAX_OFFSET_M) {
      throw new Error(
        `${face.id}: ${offset.toFixed(1)} m from ${route.id}, limit ${MAX_OFFSET_M} m`,
      );
    }
    const list = perRoute.get(route.id) ?? [];
    list.push({ id: face.id, meters });
    perRoute.set(route.id, list);
  }

  const out = new Map<string, string>();
  for (const items of perRoute.values()) {
    items.sort((a, b) => a.meters - b.meters);
    const clusters: { ids: string[]; sum: number; count: number; last: number }[] = [];
    for (const item of items) {
      const cur = clusters[clusters.length - 1];
      if (cur !== undefined && item.meters - cur.last <= SAME_EXIT_M) {
        cur.ids.push(item.id);
        cur.sum += item.meters;
        cur.count += 1;
        cur.last = item.meters;
      } else {
        clusters.push({
          ids: [item.id],
          sum: item.meters,
          count: 1,
          last: item.meters,
        });
      }
    }

    const byNumber = new Map<number, string[][]>();
    for (const cluster of clusters) {
      const mile = cluster.sum / cluster.count / METRES_PER_MILE;
      const number = Math.max(1, Math.round(mile));
      const group = byNumber.get(number) ?? [];
      group.push(cluster.ids);
      byNumber.set(number, group);
    }
    for (const [number, group] of byNumber) {
      group.forEach((ids, i) => {
        const letter = group.length > 1 ? String.fromCharCode(65 + i) : "";
        for (const id of ids) out.set(id, `${number}${letter}`);
      });
    }
  }
  return out;
}

/** Replaces `{exit}` in every text element with the face's exit number. */
export function resolveFace(
  face: SignFace,
  numbers: Map<string, string>,
): SignFace {
  const panels = face.panels.map((panel) => ({
    ...panel,
    elements: panel.elements.map((el) => {
      if (el.type !== "text" || !el.text.includes("{exit}")) return el;
      const number = numbers.get(face.id);
      if (number === undefined) {
        throw new Error(`${face.id}: {exit} has no exit number`);
      }
      return { ...el, text: el.text.split("{exit}").join(number) };
    }),
  }));
  return { ...face, panels };
}
