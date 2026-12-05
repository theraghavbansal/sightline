import { GEOMETRY_EPS, type BoundingBox, type Point2D } from '../types/domain.ts';

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function distance(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function orientedBoxToPolygon(
  cx: number,
  cy: number,
  width: number,
  height: number,
  angleDeg: number,
): Point2D[] {
  const hw = width / 2;
  const hh = height / 2;
  const rad = degToRad(angleDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const corners: Point2D[] = [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ];

  return corners.map((c) => ({
    x: Number((cx + c.x * cos - c.y * sin).toFixed(4)),
    y: Number((cy + c.x * sin + c.y * cos).toFixed(4)),
  }));
}

export function rectToPolygon(x: number, y: number, width: number, height: number): Point2D[] {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

export function polygonBounds(poly: readonly Point2D[]): BoundingBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    x: Number(minX.toFixed(4)),
    y: Number(minY.toFixed(4)),
    width: Number((maxX - minX).toFixed(4)),
    height: Number((maxY - minY).toFixed(4)),
  };
}

export function polygonCentroid(poly: readonly Point2D[]): Point2D {
  if (poly.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of poly) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / poly.length, y: sy / poly.length };
}

export function polygonArea(poly: readonly Point2D[]): number {
  if (poly.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

export function pointToSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= GEOMETRY_EPS) return distance(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

export function pointOnPolygonBoundary(p: Point2D, poly: readonly Point2D[], eps = 1e-4): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (pointToSegmentDistance(p, a, b) <= eps) {
      return true;
    }
  }
  return false;
}

/**
 * Ray-casting point-in-polygon with explicit boundary semantics.
 */
export function pointInPolygon(
  p: Point2D,
  poly: readonly Point2D[],
  boundaryInclusive = true,
): boolean {
  if (pointOnPolygonBoundary(p, poly)) {
    return boundaryInclusive;
  }
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i]!;
    const pj = poly[j]!;
    const intersect =
      pi.y > p.y !== pj.y > p.y &&
      p.x < ((pj.x - pi.x) * (p.y - pi.y)) / (pj.y - pi.y + 0.0) + pi.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

function signedArea(poly: readonly Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function ensureCCW(poly: readonly Point2D[]): Point2D[] {
  return signedArea(poly) >= 0 ? [...poly] : [...poly].reverse();
}

function isInsideHalfPlane(p: Point2D, edgeStart: Point2D, edgeEnd: Point2D): boolean {
  // For CCW clip polygon in screen coordinates (+y down or +y up):
  // Using signed cross product consistent with ensureCCW (signedArea >= 0):
  return (
    (edgeEnd.x - edgeStart.x) * (p.y - edgeStart.y) -
      (edgeEnd.y - edgeStart.y) * (p.x - edgeStart.x) >=
    -GEOMETRY_EPS
  );
}

function lineSegmentIntersection(
  s: Point2D,
  e: Point2D,
  cp1: Point2D,
  cp2: Point2D,
): Point2D {
  const dc = { x: cp1.x - cp2.x, y: cp1.y - cp2.y };
  const dp = { x: s.x - e.x, y: s.y - e.y };
  const n1 = cp1.x * cp2.y - cp1.y * cp2.x;
  const n2 = s.x * e.y - s.y * e.x;
  const denom = dc.x * dp.y - dc.y * dp.x;
  if (Math.abs(denom) <= GEOMETRY_EPS) {
    return { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 };
  }
  return {
    x: (n1 * dp.x - n2 * dc.x) / denom,
    y: (n1 * dp.y - n2 * dc.y) / denom,
  };
}

/**
 * Exact Sutherland-Hodgman clipping of subjectPoly against convex clipPoly.
 */
export function clipConvexPolygons(
  subjectPoly: readonly Point2D[],
  clipPoly: readonly Point2D[],
): Point2D[] {
  const clip = ensureCCW(clipPoly);
  let output = [...subjectPoly];
  if (output.length < 3 || clip.length < 3) return [];

  for (let i = 0; i < clip.length; i++) {
    const cp1 = clip[i]!;
    const cp2 = clip[(i + 1) % clip.length]!;
    const input = output;
    output = [];
    if (input.length === 0) break;

    let s = input[input.length - 1]!;
    for (const e of input) {
      if (isInsideHalfPlane(e, cp1, cp2)) {
        if (!isInsideHalfPlane(s, cp1, cp2)) {
          output.push(lineSegmentIntersection(s, e, cp1, cp2));
        }
        output.push(e);
      } else if (isInsideHalfPlane(s, cp1, cp2)) {
        output.push(lineSegmentIntersection(s, e, cp1, cp2));
      }
      s = e;
    }
  }
  return output;
}

export function polygonIntersectionMetrics(
  polyA: readonly Point2D[],
  polyB: readonly Point2D[],
): {
  intersects: boolean;
  intersectionArea: number;
  containmentRatioAInB: number;
  intersectionPolygon: Point2D[];
  boundaryTouchOnly: boolean;
} {
  const clipped = clipConvexPolygons(polyA, polyB);
  const intersectionArea = polygonArea(clipped);
  const areaA = Math.max(polygonArea(polyA), GEOMETRY_EPS);
  const containmentRatioAInB = Math.min(1, Math.max(0, intersectionArea / areaA));

  // Check boundary touch if area is near zero
  let boundaryTouch = false;
  if (intersectionArea <= 1e-3) {
    for (const p of polyA) {
      if (pointOnPolygonBoundary(p, polyB, 0.25)) {
        boundaryTouch = true;
        break;
      }
    }
  }

  return {
    intersects: intersectionArea > 1e-2,
    intersectionArea: Number(intersectionArea.toFixed(3)),
    containmentRatioAInB: Number(containmentRatioAInB.toFixed(4)),
    intersectionPolygon: clipped,
    boundaryTouchOnly: ! (intersectionArea > 1e-2) && boundaryTouch,
  };
}

/**
 * Minimum distance from polygon A vertices/edges to polygon B boundary.
 * Positive when A is strictly inside B, negative when outside or crossing.
 */
export function minBoundaryMargin(innerPoly: readonly Point2D[], outerPoly: readonly Point2D[]): number {
  let minMargin = Infinity;
  for (const p of innerPoly) {
    let minEdgeDist = Infinity;
    for (let i = 0; i < outerPoly.length; i++) {
      const a = outerPoly[i]!;
      const b = outerPoly[(i + 1) % outerPoly.length]!;
      const d = pointToSegmentDistance(p, a, b);
      if (d < minEdgeDist) minEdgeDist = d;
    }
    const inside = pointInPolygon(p, outerPoly, true);
    const signed = inside ? minEdgeDist : -minEdgeDist;
    if (signed < minMargin) minMargin = signed;
  }
  return Number(minMargin.toFixed(3));
}

export function bboxOverlaps(a: BoundingBox, b: BoundingBox, padding = 0): boolean {
  return (
    a.x - padding < b.x + b.width &&
    a.x + a.width + padding > b.x &&
    a.y - padding < b.y + b.height &&
    a.y + a.height + padding > b.y
  );
}

export function isInsideCanvas(poly: readonly Point2D[], width: number, height: number, margin = 4): boolean {
  return poly.every(
    (p) => p.x >= margin && p.y >= margin && p.x <= width - margin && p.y <= height - margin,
  );
}

export function minDistanceBetweenPolygons(polyA: readonly Point2D[], polyB: readonly Point2D[]): number {
  const inter = polygonIntersectionMetrics(polyA, polyB);
  if (inter.intersects) return 0;
  let minD = Infinity;
  for (const p of polyA) {
    for (let i = 0; i < polyB.length; i++) {
      const d = pointToSegmentDistance(p, polyB[i]!, polyB[(i + 1) % polyB.length]!);
      if (d < minD) minD = d;
    }
  }
  for (const p of polyB) {
    for (let i = 0; i < polyA.length; i++) {
      const d = pointToSegmentDistance(p, polyA[i]!, polyA[(i + 1) % polyA.length]!);
      if (d < minD) minD = d;
    }
  }
  return Number(minD.toFixed(3));
}

export function rotatePolygonAround(
  poly: readonly Point2D[],
  origin: Point2D,
  angleDeg: number,
): Point2D[] {
  const rad = degToRad(angleDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return poly.map((p) => {
    const dx = p.x - origin.x;
    const dy = p.y - origin.y;
    return {
      x: Number((origin.x + dx * cos - dy * sin).toFixed(4)),
      y: Number((origin.y + dx * sin + dy * cos).toFixed(4)),
    };
  });
}

export function translatePolygon(poly: readonly Point2D[], dx: number, dy: number): Point2D[] {
  return poly.map((p) => ({
    x: Number((p.x + dx).toFixed(4)),
    y: Number((p.y + dy).toFixed(4)),
  }));
}
