type Mat3 = number[];
export type Point = [number, number];

/** 2D projective transform mapping the w×h box onto four screen points (TL, TR, BR, BL). */
export function homography(w: number, h: number, d: Point[]): string {
  const adj = (m: Mat3): Mat3 => [
    m[4]! * m[8]! - m[5]! * m[7]!, m[2]! * m[7]! - m[1]! * m[8]!, m[1]! * m[5]! - m[2]! * m[4]!,
    m[5]! * m[6]! - m[3]! * m[8]!, m[0]! * m[8]! - m[2]! * m[6]!, m[2]! * m[3]! - m[0]! * m[5]!,
    m[3]! * m[7]! - m[4]! * m[6]!, m[1]! * m[6]! - m[0]! * m[7]!, m[0]! * m[4]! - m[1]! * m[3]!,
  ];
  const mm = (a: Mat3, b: Mat3): Mat3 => {
    const c: Mat3 = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      let s = 0; for (let k = 0; k < 3; k++) s += a[3 * i + k]! * b[3 * k + j]!;
      c[3 * i + j] = s;
    }
    return c;
  };
  const mv = (m: Mat3, v: number[]) => [
    m[0]! * v[0]! + m[1]! * v[1]! + m[2]! * v[2]!,
    m[3]! * v[0]! + m[4]! * v[1]! + m[5]! * v[2]!,
    m[6]! * v[0]! + m[7]! * v[1]! + m[8]! * v[2]!,
  ];
  const basis = (p: Point[]): Mat3 => {
    const [p0, p1, p2, p3] = p as [Point, Point, Point, Point];
    const m = [p0[0], p1[0], p2[0], p0[1], p1[1], p2[1], 1, 1, 1];
    const v = mv(adj(m), [p3[0], p3[1], 1]);
    return mm(m, [v[0]!, 0, 0, 0, v[1]!, 0, 0, 0, v[2]!]);
  };
  const [d0, d1, d2, d3] = d as [Point, Point, Point, Point];
  const src = basis([[0, 0], [w, 0], [0, h], [w, h]]);
  const dstM = basis([d0, d1, d3, d2]);
  const t = mm(dstM, adj(src)).map((x, _, arr) => x / arr[8]!);
  return `matrix3d(${t[0]},${t[3]},0,${t[6]},${t[1]},${t[4]},0,${t[7]},0,0,1,0,${t[2]},${t[5]},0,${t[8]})`;
}
