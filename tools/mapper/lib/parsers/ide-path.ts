import type { CarPathGroup, CarPathNode } from "../types.ts";

/**
 * @remarks Field order and the divide-by-16 scale follow re3 loader mirrors,
 * the IDE path wiki and the vanilla data; the units are not confirmed in game.
 */

export const PATH_NODES_PER_GROUP = 12;

/** Node positions in IDE path sections are object-local, scaled by 16. */
export const PATH_UNIT_DIVISOR = 16;

function emptyNode(): CarPathNode {
  return {
    type: 0,
    next: -1,
    cross: false,
    pos: [0, 0, 0],
    width: 0,
    numLeft: 0,
    numRight: 0,
  };
}

/**
 * Parses the `path` section of a GTA III IDE file and returns the car groups only.
 * Layout (re3 FileLoader: LoadPathHeader / LoadCarPathNode):
 *   header: `car|ped, <objectId>, <modelName>`
 *   12 node lines: `type, next, cross, x, y, z, width, numLeft, numRight`
 * Ped groups are consumed but dropped, so the line count stays in step.
 */
export function parseIdePaths(
  text: string,
  sourceFile: string,
): CarPathGroup[] {
  const out: CarPathGroup[] = [];
  let inPath = false;
  let header: { type: string; id: number; modelName: string } | null = null;
  let nodes: CarPathNode[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const lower = line.toLowerCase();

    if (!inPath) {
      if (lower === "path") inPath = true;
      continue;
    }
    if (lower === "end") {
      inPath = false;
      header = null;
      nodes = [];
      continue;
    }

    const parts = line.split(/[,\s]+/).filter(Boolean);
    if (!header) {
      if (parts.length < 3) continue;
      const id = Number.parseInt(parts[1], 10);
      if (!Number.isFinite(id)) continue;
      header = { type: parts[0].toLowerCase(), id, modelName: parts[2] };
      nodes = [];
      continue;
    }

    nodes.push(parseNodeLine(parts));
    if (nodes.length === PATH_NODES_PER_GROUP) {
      if (header.type === "car") {
        out.push({
          id: header.id,
          modelName: header.modelName,
          sourceFile,
          nodes,
        });
      }
      header = null;
      nodes = [];
    }
  }

  return out;
}

function parseNodeLine(parts: string[]): CarPathNode {
  const node = emptyNode();
  if (parts.length < 7) return node;
  const type = Number.parseInt(parts[0], 10);
  const next = Number.parseInt(parts[1], 10);
  const cross = Number.parseInt(parts[2], 10);
  const x = Number.parseFloat(parts[3]);
  const y = Number.parseFloat(parts[4]);
  const z = Number.parseFloat(parts[5]);
  if (![type, next, cross, x, y, z].every(Number.isFinite)) return node;
  node.type = type;
  node.next = next;
  node.cross = cross !== 0;
  node.pos = [
    x / PATH_UNIT_DIVISOR,
    y / PATH_UNIT_DIVISOR,
    z / PATH_UNIT_DIVISOR,
  ];
  // Width is stored in the same 1/16 units as the positions
  node.width = (Number.parseFloat(parts[6]) || 0) / PATH_UNIT_DIVISOR;
  node.numLeft = Number.parseInt(parts[7] ?? "0", 10) || 0;
  node.numRight = Number.parseInt(parts[8] ?? "0", 10) || 0;
  return node;
}
