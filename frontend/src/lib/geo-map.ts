import type { MapRegion } from "./world-dot-map";

/** Which dots of the Pipeline dot map (lib/world-dot-map.ts) light up for a geography, by its code.
 *  A geography not listed here still appears as a chip under the map; add its code when one is created. */
export const GEO_MAP_REGION: Record<string, MapRegion> = {
  US: "us",
  MEA: "mea",
  APAC: "apac",
};
