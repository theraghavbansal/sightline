import type { DifficultyLevel, ModelMetricsSummary } from '../../types/api';

const MODEL_COLORS = ['#22D3EE', '#F59E0B', '#A78BFA', '#10B981', '#F43F5E'];

export function WilsonForestChart({ models }: { models: ModelMetricsSummary[] }) {
  if (models.length === 0) return null;
  const rowHeight = 52;
  const width = 620;
  const height = models.length * rowHeight + 48;
  const padLeft = 220;
  const padRight = 85;
  const plotW = width - padLeft - padRight;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full overflow-visible">
      {/* Gridlines 0%..100% */}
      {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
        const x = padLeft + tick * plotW;
        return (
          <g key={tick}>
            <line
              x1={x}
              y1={16}
              x2={x}
              y2={height - 22}
              stroke="#1E293B"
              strokeDasharray={tick === 0.5 ? '4 3' : undefined}
            />
            <text
              x={x}
              y={height - 6}
              textAnchor="middle"
              fill="#64748B"
              fontSize={10}
              fontFamily="JetBrains Mono, monospace"
            >
              {Math.round(tick * 100)}%
            </text>
          </g>
        );
      })}

      {models.map((m, idx) => {
        const y = 24 + idx * rowHeight + rowHeight / 2 - 8;
        const color = MODEL_COLORS[idx % MODEL_COLORS.length]!;
        const xMean = padLeft + m.accuracy.proportion * plotW;
        const xLo = padLeft + m.accuracy.lower95 * plotW;
        const xHi = padLeft + m.accuracy.upper95 * plotW;

        return (
          <g key={m.model.modelId}>
            <text
              x={padLeft - 12}
              y={y - 2}
              textAnchor="end"
              fill="#E2E8F0"
              fontSize={11.5}
              fontWeight={600}
            >
              {m.model.displayName.slice(0, 28)}
            </text>
            <text
              x={padLeft - 12}
              y={y + 12}
              textAnchor="end"
              fill={m.model.isLiveApi ? '#22D3EE' : '#94A3B8'}
              fontSize={9.5}
              fontFamily="JetBrains Mono, monospace"
            >
              {m.model.isLiveApi ? 'LIVE API' : 'SYNTHETIC'} • n={m.validScoredCount}
            </text>

            {/* CI Whisker */}
            <line x1={xLo} y1={y} x2={xHi} y2={y} stroke={color} strokeWidth={2.5} opacity={0.85} />
            <line x1={xLo} y1={y - 5} x2={xLo} y2={y + 5} stroke={color} strokeWidth={2} />
            <line x1={xHi} y1={y - 5} x2={xHi} y2={y + 5} stroke={color} strokeWidth={2} />
            <circle cx={xMean} cy={y} r={5.5} fill={color} stroke="#090D16" strokeWidth={1.8} />

            {/* Value & CI Label */}
            <text
              x={padLeft + plotW + 10}
              y={y + 4}
              fill="#F8FAFC"
              fontSize={11}
              fontFamily="JetBrains Mono, monospace"
              fontWeight={700}
            >
              {(m.accuracy.proportion * 100).toFixed(1)}%
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function CategoryGroupedChart({ models }: { models: ModelMetricsSummary[] }) {
  if (models.length === 0) return null;
  const categories = Object.keys(models[0]?.byCategory ?? {});
  if (categories.length === 0) return null;

  const width = 760;
  const height = 270;
  const padL = 44;
  const padB = 64;
  const padT = 20;
  const plotW = width - padL - 20;
  const plotH = height - padT - padB;
  const groupW = plotW / categories.length;
  const barW = Math.min(18, (groupW - 14) / Math.max(1, models.length));

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padT + (1 - t) * plotH;
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={width - 10} y2={y} stroke="#1E293B" strokeWidth={1} />
              <text
                x={padL - 8}
                y={y + 3}
                textAnchor="end"
                fill="#64748B"
                fontSize={10}
                fontFamily="JetBrains Mono, monospace"
              >
                {Math.round(t * 100)}%
              </text>
            </g>
          );
        })}

        {categories.map((cat, ci) => {
          const gx = padL + ci * groupW + groupW / 2;
          const totalBarsW = models.length * (barW + 3);
          const startX = gx - totalBarsW / 2;

          return (
            <g key={cat}>
              {models.map((m, mi) => {
                const stat = m.byCategory[cat];
                const pct = stat?.proportion ?? 0;
                const bh = pct * plotH;
                const bx = startX + mi * (barW + 3);
                const by = padT + plotH - bh;
                const color = MODEL_COLORS[mi % MODEL_COLORS.length]!;
                return (
                  <g key={m.model.modelId}>
                    <rect
                      x={bx}
                      y={by}
                      width={barW}
                      height={Math.max(2, bh)}
                      rx={2}
                      fill={color}
                      opacity={0.9}
                    >
                      <title>{`${m.model.displayName} | ${cat}: ${(pct * 100).toFixed(1)}% (${stat?.count ?? 0}/${stat?.total ?? 0})`}</title>
                    </rect>
                  </g>
                );
              })}
              <text
                x={gx}
                y={padT + plotH + 16}
                textAnchor="middle"
                fill="#CBD5E1"
                fontSize={10}
                transform={`rotate(-18 ${gx} ${padT + plotH + 16})`}
              >
                {cat.replace('_', ' ')}
              </text>
              <text
                x={gx}
                y={padT + plotH + 40}
                textAnchor="middle"
                fill="#64748B"
                fontSize={9}
                fontFamily="JetBrains Mono, monospace"
              >
                n={models[0]?.byCategory[cat]?.total ?? 0}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Legend */}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-4 text-xs">
        {models.map((m, idx) => (
          <div key={m.model.modelId} className="flex items-center gap-1.5 text-slate-300">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: MODEL_COLORS[idx % MODEL_COLORS.length] }}
            />
            <span>{m.model.displayName}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DifficultyCurveChart({ models }: { models: ModelMetricsSummary[] }) {
  const levels: DifficultyLevel[] = ['easy', 'medium', 'hard', 'expert'];
  const width = 460;
  const height = 210;
  const padL = 44;
  const padR = 24;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const y = padT + (1 - t) * plotH;
        return (
          <g key={t}>
            <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1E293B" />
            <text
              x={padL - 8}
              y={y + 3}
              textAnchor="end"
              fill="#64748B"
              fontSize={9.5}
              fontFamily="JetBrains Mono, monospace"
            >
              {Math.round(t * 100)}%
            </text>
          </g>
        );
      })}

      {levels.map((lvl, idx) => {
        const x = padL + (idx / (levels.length - 1)) * plotW;
        return (
          <text
            key={lvl}
            x={x}
            y={height - 10}
            textAnchor="middle"
            fill="#94A3B8"
            fontSize={10.5}
            fontWeight={600}
          >
            {lvl.toUpperCase()}
          </text>
        );
      })}

      {models.map((m, mi) => {
        const color = MODEL_COLORS[mi % MODEL_COLORS.length]!;
        const pts = levels.map((lvl, idx) => {
          const x = padL + (idx / (levels.length - 1)) * plotW;
          const pct = m.byDifficulty[lvl]?.proportion ?? 0;
          const y = padT + (1 - pct) * plotH;
          return { x, y, pct, count: m.byDifficulty[lvl]?.count ?? 0, total: m.byDifficulty[lvl]?.total ?? 0 };
        });

        return (
          <g key={m.model.modelId}>
            <polyline
              fill="none"
              stroke={color}
              strokeWidth={2.4}
              points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
            />
            {pts.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r={4.5} fill={color} stroke="#090D16" strokeWidth={1.5}>
                <title>{`${m.model.displayName} (${levels[i]}): ${(p.pct * 100).toFixed(1)}% (${p.count}/${p.total})`}</title>
              </circle>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

export function CounterfactualQuadrantChart({ models }: { models: ModelMetricsSummary[] }) {
  const width = 460;
  const height = 210;
  const padL = 52;
  const padR = 24;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full">
      <rect x={padL} y={padT} width={plotW} height={plotH} fill="#0A0F1A" stroke="#1E293B" />
      <line x1={padL + plotW / 2} y1={padT} x2={padL + plotW / 2} y2={padT + plotH} stroke="#1E293B" strokeDasharray="4 4" />
      <line x1={padL} y1={padT + plotH / 2} x2={padL + plotW} y2={padT + plotH / 2} stroke="#1E293B" strokeDasharray="4 4" />

      <text x={padL + plotW - 6} y={padT + 14} textAnchor="end" fill="#10B981" fontSize={9.5} fontFamily="JetBrains Mono, monospace">
        IDEAL: SENSITIVE & INVARIANT
      </text>

      <text x={padL + plotW / 2} y={height - 8} textAnchor="middle" fill="#94A3B8" fontSize={10}>
        Counterfactual Sensitivity (Change Pairs) →
      </text>
      <text
        x={14}
        y={padT + plotH / 2}
        textAnchor="middle"
        fill="#94A3B8"
        fontSize={10}
        transform={`rotate(-90 14 ${padT + plotH / 2})`}
      >
        Invariance →
      </text>

      {models.map((m, idx) => {
        const color = MODEL_COLORS[idx % MODEL_COLORS.length]!;
        const x = padL + m.counterfactualSensitivity.proportion * plotW;
        const y = padT + (1 - m.invariance.proportion) * plotH;
        return (
          <g key={m.model.modelId}>
            <circle cx={x} cy={y} r={7} fill={color} stroke="#090D16" strokeWidth={2}>
              <title>{`${m.model.displayName}: Sensitivity ${(m.counterfactualSensitivity.proportion * 100).toFixed(1)}%, Invariance ${(m.invariance.proportion * 100).toFixed(1)}%`}</title>
            </circle>
            <text
              x={Math.min(padL + plotW - 60, x + 10)}
              y={Math.max(padT + 16, y + 3)}
              fill="#E2E8F0"
              fontSize={10}
              fontWeight={600}
            >
              {m.model.displayName.split(' ')[0]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
