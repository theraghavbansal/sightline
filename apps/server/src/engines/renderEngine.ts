import { Resvg } from '@resvg/resvg-js';
import type { SceneGraph, SceneObject, WarehouseZone } from '../types/domain.ts';
import { sha256Hex } from './prng.ts';

function escapeXml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function renderZoneSvg(zone: WarehouseZone): string {
  const { x, y, width, height } = zone.bbox;
  const dash = zone.type === 'restricted_zone' ? 'stroke-dasharray="8 5"' : zone.type === 'storage_zone' ? 'stroke-dasharray="6 4"' : '';
  const hatch =
    zone.type === 'restricted_zone'
      ? `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="url(#hazard-hatch)" opacity="0.35"/>`
      : '';

  return `<g data-zone-id="${escapeXml(zone.id)}">
    <rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${zone.color}" stroke="${zone.strokeColor}" stroke-width="2" ${dash} rx="4"/>
    ${hatch}
    <text x="${x + 10}" y="${y + 20}" fill="${zone.strokeColor}" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="700" letter-spacing="0.4">${escapeXml(zone.label.toUpperCase())}</text>
  </g>`;
}

function renderObjectShapeSvg(obj: SceneObject): string {
  const hw = obj.width / 2;
  const hh = obj.height / 2;
  let inner = '';

  if (obj.type === 'forklift') {
    // Forks extend to +x; chassis behind; overhead cage bars
    inner = `
      <rect x="${-hw}" y="${-hh}" width="${obj.width - 14}" height="${obj.height}" rx="4" fill="${obj.color}" stroke="#FEF3C7" stroke-width="1.5"/>
      <rect x="${-hw + 4}" y="${-hh + 5}" width="12" height="${obj.height - 10}" rx="2" fill="#78350F"/>
      <rect x="${-hw + 18}" y="${-hh + 4}" width="18" height="${obj.height - 8}" rx="2" fill="#1E293B" stroke="#FDE68A" stroke-width="1"/>
      <rect x="${hw - 15}" y="${-hh + 4}" width="15" height="5" rx="1" fill="#CBD5E1"/>
      <rect x="${hw - 15}" y="${hh - 9}" width="15" height="5" rx="1" fill="#CBD5E1"/>
      <polygon points="${hw - 2},0 ${hw - 10},-5 ${hw - 10},5" fill="#FEF08A"/>
    `;
  } else if (obj.type === 'worker') {
    const r = Math.min(hw, hh);
    inner = `
      <circle cx="0" cy="0" r="${r}" fill="${obj.color}" stroke="#ECFCCB" stroke-width="1.8"/>
      <circle cx="0" cy="0" r="${r * 0.56}" fill="#FACC15" stroke="#1E293B" stroke-width="1.2"/>
      <circle cx="${r * 0.42}" cy="0" r="2.5" fill="#0F172A"/>
    `;
  } else if (obj.type === 'pallet') {
    inner = `
      <rect x="${-hw}" y="${-hh}" width="${obj.width}" height="${obj.height}" rx="2" fill="#92400E" stroke="#F59E0B" stroke-width="1.4"/>
      <line x1="${-hw}" y1="${-hh + 9}" x2="${hw}" y2="${-hh + 9}" stroke="#FDE68A" stroke-width="1.2" opacity="0.6"/>
      <line x1="${-hw}" y1="0" x2="${hw}" y2="0" stroke="#FDE68A" stroke-width="1.2" opacity="0.6"/>
      <line x1="${-hw}" y1="${hh - 9}" x2="${hw}" y2="${hh - 9}" stroke="#FDE68A" stroke-width="1.2" opacity="0.6"/>
      <rect x="${-hw + 6}" y="${-hh + 6}" width="${obj.width - 12}" height="${obj.height - 12}" rx="2" fill="#B45309" stroke="#FCD34D" stroke-width="1"/>
    `;
  } else if (obj.type === 'rack') {
    const isCanopy = obj.variant === 'opaque_canopy' || obj.variant === 'overhead_gantry';
    inner = `
      <rect x="${-hw}" y="${-hh}" width="${obj.width}" height="${obj.height}" rx="3" fill="${isCanopy ? '#334155' : '#475569'}" stroke="#94A3B8" stroke-width="1.8"/>
      <line x1="${-hw + 6}" y1="${-hh + 6}" x2="${hw - 6}" y2="${hh - 6}" stroke="#64748B" stroke-width="1.5"/>
      <line x1="${hw - 6}" y1="${-hh + 6}" x2="${-hw + 6}" y2="${hh - 6}" stroke="#64748B" stroke-width="1.5"/>
      <rect x="${-hw + 4}" y="${-hh + 4}" width="${obj.width - 8}" height="${obj.height - 8}" fill="none" stroke="#CBD5E1" stroke-width="0.8" opacity="0.45"/>
    `;
  } else if (obj.type === 'obstacle') {
    inner = `
      <rect x="${-hw}" y="${-hh}" width="${obj.width}" height="${obj.height}" rx="3" fill="#DC2626" stroke="#FCA5A5" stroke-width="2"/>
      <line x1="${-hw + 4}" y1="${-hh + 4}" x2="${hw - 4}" y2="${hh - 4}" stroke="#FFFFFF" stroke-width="2.6"/>
      <line x1="${hw - 4}" y1="${-hh + 4}" x2="${-hw + 4}" y2="${hh - 4}" stroke="#FFFFFF" stroke-width="2.6"/>
    `;
  } else if (obj.type === 'exit') {
    inner = `
      <rect x="${-hw}" y="${-hh}" width="${obj.width}" height="${obj.height}" rx="3" fill="#059669" stroke="#6EE7B7" stroke-width="2"/>
      <polygon points="0,${-hh + 3} -7,${hh - 5} 7,${hh - 5}" fill="#ECFDF5"/>
    `;
  }

  return `<g data-object-id="${escapeXml(obj.id)}" transform="translate(${obj.cx}, ${obj.cy}) rotate(${obj.angleDeg})">
    ${inner}
  </g>`;
}

function renderObjectTagSvg(obj: SceneObject): string {
  if (!obj.displayTag) return '';
  // Place small crisp badge inside/beside object without leaking internal database IDs
  const badgeW = obj.displayTag.length > 2 ? 28 : 20;
  const badgeH = 16;
  const bx = obj.cx - badgeW / 2;
  const by = obj.type === 'exit' ? obj.cy + (obj.cy < 100 ? 15 : -31) : obj.cy - obj.height / 2 - 19;
  const clampedY = Math.max(4, Math.min(745, by));

  return `<g data-tag-for="${escapeXml(obj.id)}">
    <rect x="${bx}" y="${clampedY}" width="${badgeW}" height="${badgeH}" rx="4" fill="#090D16" stroke="#E2E8F0" stroke-width="1"/>
    <text x="${obj.cx}" y="${clampedY + 12}" text-anchor="middle" fill="#F8FAFC" font-family="DejaVu Sans Mono, monospace" font-size="11" font-weight="700">${escapeXml(obj.displayTag)}</text>
  </g>`;
}

export function renderSceneSvg(scene: SceneGraph): string {
  const { width, height, pxPerMeter } = scene.coordinateSystem;
  const gridStep = pxPerMeter * 2; // 32px = 2 meters

  const gridLines: string[] = [];
  for (let x = gridStep; x < width; x += gridStep) {
    gridLines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${height}" stroke="${scene.theme.gridColor}" stroke-width="1"/>`);
  }
  for (let y = gridStep; y < height; y += gridStep) {
    gridLines.push(`<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="${scene.theme.gridColor}" stroke-width="1"/>`);
  }

  const nodeMap = new Map(scene.navGraph.nodes.map((n) => [n.id, n]));
  const aisleLines = scene.navGraph.edges
    .map((e) => {
      const a = nodeMap.get(e.from);
      const b = nodeMap.get(e.to);
      if (!a || !b) return '';
      const stroke = e.blocked ? '#7F1D1D' : '#1E293B';
      const centerStroke = e.blocked ? '#EF4444' : '#334155';
      return `<g data-edge-id="${escapeXml(e.id)}">
        <line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${stroke}" stroke-width="26" stroke-linecap="round" opacity="0.72"/>
        <line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${centerStroke}" stroke-width="2" stroke-dasharray="8 6"/>
      </g>`;
    })
    .join('\n');

  const decorationsSvg = scene.decorations
    .map(
      (d) =>
        `<rect x="${-d.width / 2}" y="${-d.height / 2}" width="${d.width}" height="${d.height}" fill="${d.color}" transform="translate(${d.x}, ${d.y}) rotate(${d.angleDeg})"/>`,
    )
    .join('\n');

  const zonesSvg = scene.zones.map(renderZoneSvg).join('\n');

  const sortedObjects = [...scene.objects].sort((a, b) => a.zOrder - b.zOrder || a.id.localeCompare(b.id));
  const objectsSvg = sortedObjects.map(renderObjectShapeSvg).join('\n');
  const tagsSvg = sortedObjects
    .filter((o) => o.visibility.visibleFraction >= 0.05)
    .map(renderObjectTagSvg)
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <pattern id="hazard-hatch" width="12" height="12" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
      <line x1="0" y1="0" x2="0" y2="12" stroke="#F43F5E" stroke-width="2"/>
    </pattern>
  </defs>
  <g id="layer-background">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${scene.theme.floorColor}"/>
    ${gridLines.join('\n')}
    <rect x="2" y="2" width="${width - 4}" height="${height - 4}" fill="none" stroke="#334155" stroke-width="4"/>
  </g>
  <g id="layer-aisles">
    ${aisleLines}
  </g>
  <g id="layer-zones">
    ${zonesSvg}
  </g>
  <g id="layer-decorations">
    ${decorationsSvg}
  </g>
  <g id="layer-objects">
    ${objectsSvg}
  </g>
  <g id="layer-labels">
    ${tagsSvg}
    <g transform="translate(14, ${height - 26})">
      <rect x="0" y="0" width="142" height="18" rx="3" fill="rgba(9,13,22,0.85)" stroke="#334155" stroke-width="1"/>
      <line x1="8" y1="12" x2="40" y2="12" stroke="#22D3EE" stroke-width="2"/>
      <text x="48" y="13" fill="#CBD5E1" font-family="DejaVu Sans Mono, monospace" font-size="10">2m (${pxPerMeter * 2}px) TOP-DOWN</text>
    </g>
  </g>
</svg>`;
}

export interface RenderedSceneAssets {
  svg: string;
  pngBuffer: Buffer;
  imageSha256: string;
  width: number;
  height: number;
}

export function renderSceneToAssets(scene: SceneGraph): RenderedSceneAssets {
  const svg = renderSceneSvg(scene);
  const resvg = new Resvg(svg, {
    fitTo: {
      mode: 'width',
      value: scene.coordinateSystem.width,
    },
    font: {
      loadSystemFonts: true,
    },
  });
  const pngData = resvg.render();
  const pngBuffer = Buffer.from(pngData.asPng());
  const imageSha256 = sha256Hex(pngBuffer);

  return {
    svg,
    pngBuffer,
    imageSha256,
    width: pngData.width,
    height: pngData.height,
  };
}
