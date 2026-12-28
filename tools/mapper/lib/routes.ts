import {
  DIRT_BRANCH_KNOTS,
  UPLAND_ROAD_KNOTS,
} from "../../../scripts/north-routes.ts";
import { TUNNEL_SPECS } from "../../../scripts/north-tunnels.ts";
import type { SplinePath } from "./types.ts";

export function getMapSplines(): SplinePath[] {
  const tunnelPortals: SplinePath[] = TUNNEL_SPECS.map((t) => {
    const [cx, cy] = t.center;
    const z = t.origin[2];
    const [hx, hy] = t.heading;
    return {
      id: `portal-${t.name}`,
      label: `${t.name} portal axis`,
      color: "#ff55aa",
      halfWidth: 5.5,
      points: [
        [cx - hx * 40, cy - hy * 40, z],
        [cx, cy, z],
        [cx + hx * 60, cy + hy * 60, z],
      ],
    };
  });

  return [
    {
      id: "i287-upland",
      label: "I-287 Upland Road",
      color: "#38bdf8",
      halfWidth: 6.0,
      points: UPLAND_ROAD_KNOTS,
    },
    {
      id: "dirt-branch",
      label: "North Shoreside Dirt Branch",
      color: "#d29922",
      halfWidth: 4.0,
      points: DIRT_BRANCH_KNOTS,
    },
    ...tunnelPortals,
  ];
}
