/** [amplitude, period (s), phase] for one axis of a drifting cut-line point. */
type Drift = [number, number, number];

export interface Topology {
  /** Named points in slab space (u right, v down, 0..1). */
  base: Record<string, [number, number]>;
  /** Five cells, each a polygon of point names. */
  cells: string[][];
  drift: Record<string, { u?: Drift; v?: Drift }>;
  /** Junctions that lean away from the pointer. */
  pushKeys: ('J1' | 'J2')[];
}

// Five-cell topologies, after the Facet reference.
export const LANDSCAPE: Topology = {
  base: {
    TL: [0, 0], TR: [1, 0], BR: [1, 1], BL: [0, 1],
    T1: [0.38, 0], R1: [1, 0.40], B1: [0.70, 1], B0: [0.30, 1], L1: [0, 0.58],
    J1: [0.44, 0.48], J2: [0.68, 0.56],
  },
  cells: [
    ['TL', 'T1', 'J1', 'L1'],
    ['T1', 'TR', 'R1', 'J2', 'J1'],
    ['R1', 'BR', 'B1', 'J2'],
    ['J2', 'B1', 'B0', 'J1'],
    ['L1', 'J1', 'B0', 'BL'],
  ],
  drift: {
    T1: { u: [0.03, 13, 0] }, B1: { u: [0.03, 11, 2] }, B0: { u: [0.03, 17, 1] },
    R1: { v: [0.03, 15, 1.3] }, L1: { v: [0.03, 19, 0.5] },
    J1: { u: [0.03, 16, 0.7], v: [0.05, 12, 2.1] },
    J2: { u: [0.03, 14, 2.6], v: [0.05, 18, 0.3] },
  },
  pushKeys: ['J1', 'J2'],
};

// Portrait keeps the whole orange call-to-action block on one shard: the lowest seam
// runs between "BLACK." and the supporting copy (seam = its v position).
export function portraitTopology(seam: number): Topology {
  return {
    base: {
      TL: [0, 0], TR: [1, 0], BR: [1, 1], BL: [0, 1],
      T1: [0.72, 0], R1: [1, 0.38], R2: [1, seam], L2: [0, seam], L1: [0, 0.44],
      J1: [0.66, 0.43], J2: [0.52, seam],
    },
    cells: [
      ['TL', 'T1', 'J1', 'L1'],
      ['T1', 'TR', 'R1', 'J1'],
      ['L1', 'J1', 'J2', 'L2'],
      ['J1', 'R1', 'R2', 'J2'],
      ['L2', 'R2', 'BR', 'BL'],
    ],
    drift: {
      T1: { u: [0.03, 13, 0] }, R1: { v: [0.02, 15, 1.3] }, L1: { v: [0.02, 19, 0.5] },
      J1: { u: [0.03, 16, 0.7], v: [0.015, 12, 2.1] }, J2: { u: [0.04, 14, 2.6] },
    },
    pushKeys: ['J1'],
  };
}
