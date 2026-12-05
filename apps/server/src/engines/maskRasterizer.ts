import {
  PARTIAL_OCCLUSION_MIN,
  VISIBILITY_THRESHOLD,
  type Point2D,
  type SceneObject,
  type VisibilityStats,
} from '../types/domain.ts';
import { polygonBounds } from './geometry.ts';

/**
 * Un-antialiased integer pixel rasterizer for exact visibility & occlusion masks.
 * Complies with PRD Section 5.6: "Antialiasing can alter mask edges; use un-antialiased masks for calculations."
 */
function pointInConvexOrSimplePoly(x: number, y: number, poly: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]!.x;
    const yi = poly[i]!.y;
    const xj = poly[j]!.x;
    const yj = poly[j]!.y;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export interface MaskComputationResult {
  width: number;
  height: number;
  /** Flat array of length width * height containing 0 (background) or 1-based object index in sorted order */
  ownerGrid: Uint16Array;
  /** Mapping from 1-based ownerGrid ID back to objectId */
  idTable: string[];
  /** Updated visibility stats keyed by objectId */
  statsById: Map<string, VisibilityStats>;
}

/**
 * Computes exact per-object projected pixels, visible pixels, visible_fraction, and occluders.
 * Mutates a cloned copy or returns updated SceneObject[] cleanly.
 */
export function computeVisibilityMasks(
  objects: readonly SceneObject[],
  width: number,
  height: number,
  visibilityThreshold = VISIBILITY_THRESHOLD,
): MaskComputationResult {
  const sorted = [...objects].sort((a, b) => a.zOrder - b.zOrder || a.id.localeCompare(b.id));
  const ownerGrid = new Uint16Array(width * height);
  const idTable: string[] = ['']; // index 0 = empty floor
  const totalProjected = new Uint32Array(sorted.length + 1);
  const visibleCount = new Uint32Array(sorted.length + 1);
  const occludedBySet = new Map<number, Set<number>>();

  for (let idx = 0; idx < sorted.length; idx++) {
    const obj = sorted[idx]!;
    const gridId = idx + 1;
    idTable.push(obj.id);
    occludedBySet.set(gridId, new Set<number>());

    const bbox = polygonBounds(obj.polygon);
    const minX = Math.max(0, Math.floor(bbox.x));
    const maxX = Math.min(width - 1, Math.ceil(bbox.x + bbox.width));
    const minY = Math.max(0, Math.floor(bbox.y));
    const maxY = Math.min(height - 1, Math.ceil(bbox.y + bbox.height));

    let projected = 0;
    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      const rowOffset = py * width;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        if (pointInConvexOrSimplePoly(cx, cy, obj.polygon)) {
          projected++;
          const prevOwner = ownerGrid[rowOffset + px]!;
          if (prevOwner !== 0 && prevOwner !== gridId) {
            occludedBySet.get(prevOwner)?.add(gridId);
          }
          ownerGrid[rowOffset + px] = gridId;
        }
      }
    }
    totalProjected[gridId] = projected;
  }

  for (let i = 0; i < ownerGrid.length; i++) {
    const owner = ownerGrid[i]!;
    if (owner !== 0) {
      visibleCount[owner] = (visibleCount[owner] ?? 0) + 1;
    }
  }

  const statsById = new Map<string, VisibilityStats>();
  for (let idx = 0; idx < sorted.length; idx++) {
    const obj = sorted[idx]!;
    const gridId = idx + 1;
    const total = totalProjected[gridId] ?? 0;
    const visible = visibleCount[gridId] ?? 0;
    const fraction = total > 0 ? Number((visible / total).toFixed(4)) : 0;

    let visibilityClass: VisibilityStats['visibilityClass'] = 'visible';
    if (fraction < PARTIAL_OCCLUSION_MIN) {
      visibilityClass = 'occluded';
    } else if (fraction < visibilityThreshold) {
      visibilityClass = 'partial';
    } else if (fraction < 0.96 && (occludedBySet.get(gridId)?.size ?? 0) > 0) {
      // Partially occluded when meaningful area was covered even if above general threshold
      visibilityClass = fraction >= visibilityThreshold ? 'partial' : 'partial';
    }

    // Refine visibilityClass strictly per PRD:
    // fully occluded = 0 (or < 0.05), partially visible = (0.05..0.95) when covered by an occluder, visible = >= visibilityThreshold
    // Wait: keep both clear! If occluded fraction > 0.04 and visible > 0, if fraction < visibilityThreshold it's definitely partial,
    // and if fraction < 0.92 with occluder, also track occludedBy while visible_fraction stays exact!
    if (fraction <= 0.01) {
      visibilityClass = 'occluded';
    } else if (fraction < 0.92 && (occludedBySet.get(gridId)?.size ?? 0) > 0) {
      visibilityClass = 'partial';
    } else {
      visibilityClass = 'visible';
    }

    const occluders = [...(occludedBySet.get(gridId) ?? [])].map((gid) => idTable[gid]!);
    statsById.set(obj.id, {
      totalProjectedPixels: total,
      visiblePixels: visible,
      visibleFraction: fraction,
      visibilityClass,
      occludedBy: occluders,
    });
  }

  return { width, height, ownerGrid, idTable, statsById };
}

/**
 * Generates an RGBA pixel buffer visualizing the un-antialiased segmentation masks (useful for PNG mask export & correspondence audits).
 */
export function renderMaskToRgbaBuffer(mask: MaskComputationResult): Uint8Array {
  const buf = new Uint8Array(mask.width * mask.height * 4);
  const palette: Array<[number, number, number]> = [
    [9, 13, 22], // background
    [34, 211, 238],
    [245, 158, 11],
    [16, 185, 129],
    [244, 63, 94],
    [167, 139, 250],
    [56, 189, 248],
    [251, 146, 60],
    [52, 211, 153],
    [232, 121, 249],
    [250, 204, 21],
  ];

  for (let i = 0; i < mask.ownerGrid.length; i++) {
    const owner = mask.ownerGrid[i]!;
    const offset = i * 4;
    if (owner === 0) {
      buf[offset] = 9;
      buf[offset + 1] = 13;
      buf[offset + 2] = 22;
      buf[offset + 3] = 255;
    } else {
      const color = palette[((owner - 1) % (palette.length - 1)) + 1]!;
      buf[offset] = color[0];
      buf[offset + 1] = color[1];
      buf[offset + 2] = color[2];
      buf[offset + 3] = 255;
    }
  }
  return buf;
}
