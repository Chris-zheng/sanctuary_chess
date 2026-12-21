// Longitudinal 5-Axis Competency Radar, Week-over-Week Trend Curve & Cross-Week Verification
import { useMemo, useState } from 'react';
import {
  LONGITUDINAL_AXIS_ORDER,
  type CrossWeekVerification,
  type LongitudinalAxisId,
  type LongitudinalSummary,
  type WeeklyRadarPoint,
} from '../../shared/longitudinalReport';

export interface LongitudinalDataDto {
  weeks: WeeklyRadarPoint[];
  summary: LongitudinalSummary;
  verification: CrossWeekVerification;
}

interface LongitudinalPanelProps {
  data: LongitudinalDataDto;
  selectedWeekStart: number | null;
  locale: 'zh' | 'en';
  onSelectWeek?: (weekStart: number) => void;
}

const AXIS_LABELS: Record<
  LongitudinalAxisId,
  { zh: string; en: string; descZh: string; descEn: string }
> = {
  openingTransition: {
    zh: '开局衔接',
    en: 'Opening Transition',
    descZh: '开局谱胜率与前 12 回合失误控制',
    descEn: 'Opening score rate and move 1–12 blunder control',
  },
  tacticalAlertness: {
    zh: '战术警觉',
    en: 'Tactical Alertness',
    descZh: '中局大失误密度、丢分幅度与错题复训',
    descEn: 'Middlegame blunder density, eval drop, and SRS drills',
  },
  advantageConversion: {
    zh: '胜势转化',
    en: 'Conversion',
    descZh: '综合得分率、等级分净变化与黑白均衡度',
    descEn: 'Score rate, rating delta, and White/Black balance',
  },
  timeDiscipline: {
    zh: '时间纪律',
    en: 'Time Discipline',
    descZh: '冲动走子占比 (<3s) 与读秒危局败率',
    descEn: 'Impulsive moves (<3s) and time-trouble loss rate',
  },
  endgameExecution: {
    zh: '残局兑现',
    en: 'Endgame Execution',
    descZh: '长盘对局收官稳定性与残局漏着控制',
    descEn: 'Long-game conversion stability and endgame accuracy',
  },
};

type TrendMetric = 'overall' | LongitudinalAxisId;

function formatShortDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function polarPoint(
  cx: number,
  cy: number,
  radius: number,
  index: number,
  total: number
): { x: number; y: number } {
  const angle = -Math.PI / 2 + (index * Math.PI * 2) / total;
  return {
    x: cx + Math.cos(angle) * radius,
    y: cy + Math.sin(angle) * radius,
  };
}

function polygonPoints(
  scores: Record<LongitudinalAxisId, number | null>,
  cx: number,
  cy: number,
  maxRadius: number
): string {
  return LONGITUDINAL_AXIS_ORDER.map((axis, idx) => {
    const val = scores[axis];
    const ratio = val === null ? 0.06 : Math.max(0.08, Math.min(1, val / 100));
    const pt = polarPoint(cx, cy, maxRadius * ratio, idx, LONGITUDINAL_AXIS_ORDER.length);
    return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
  }).join(' ');
}

function formatDelta(delta: number | null): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (delta === null) return { text: '—', tone: 'flat' };
  if (delta > 0) return { text: `+${delta}`, tone: 'up' };
  if (delta < 0) return { text: `${delta}`, tone: 'down' };
  return { text: '0', tone: 'flat' };
}

export default function LongitudinalPanel({
  data,
  selectedWeekStart,
  locale,
  onSelectWeek,
}: LongitudinalPanelProps) {
  const isEn = locale === 'en';
  const [trendMetric, setTrendMetric] = useState<TrendMetric>('overall');

  const trendOptions: Array<{ id: TrendMetric; label: string }> = useMemo(
    () => [
      { id: 'overall', label: isEn ? 'Overall' : '综合' },
      ...LONGITUDINAL_AXIS_ORDER.map((id) => ({
        id,
        label: isEn ? AXIS_LABELS[id].en : AXIS_LABELS[id].zh,
      })),
    ],
    [isEn]
  );

  // Anchor radar comparison to selectedWeekStart if present in weeks, else latest week
  const { activePoint, prevPoint } = useMemo(() => {
    if (data.weeks.length === 0) {
      return { activePoint: null, prevPoint: null };
    }
    const idx =
      selectedWeekStart !== null
        ? data.weeks.findIndex((w) => w.weekStart === selectedWeekStart)
        : -1;
    const activeIdx = idx >= 0 ? idx : data.weeks.length - 1;
    return {
      activePoint: data.weeks[activeIdx] ?? null,
      prevPoint: activeIdx > 0 ? data.weeks[activeIdx - 1] : null,
    };
  }, [data.weeks, selectedWeekStart]);

  const activeAxes = useMemo(() => {
    return LONGITUDINAL_AXIS_ORDER.map((id) => {
      const current = activePoint ? activePoint.scores[id] : null;
      const previous = prevPoint ? prevPoint.scores[id] : null;
      const delta = current !== null && previous !== null ? current - previous : null;
      return { id, current, previous, delta };
    });
  }, [activePoint, prevPoint]);

  const overallCurrent = activePoint?.overall ?? null;
  const overallPrevious = prevPoint?.overall ?? null;
  const overallDelta =
    overallCurrent !== null && overallPrevious !== null ? overallCurrent - overallPrevious : null;
  const overallDeltaMeta = formatDelta(overallDelta);

  const trendPoints = useMemo(() => {
    return data.weeks.map((w) => ({
      weekStart: w.weekStart,
      label: formatShortDate(w.weekStart),
      value: trendMetric === 'overall' ? w.overall : w.scores[trendMetric],
      isSelected: activePoint?.weekStart === w.weekStart,
    }));
  }, [data.weeks, trendMetric, activePoint]);

  const validTrendPoints = trendPoints.filter((p) => p.value !== null);

  const radarSize = 264;
  const cx = radarSize / 2;
  const cy = radarSize / 2 + 4;
  const maxR = 86;

  const trendW = 460;
  const trendH = 190;
  const padL = 34;
  const padR = 18;
  const padT = 18;
  const padB = 28;
  const plotW = trendW - padL - padR;
  const plotH = trendH - padT - padB;

  const plottedDots = trendPoints.map((pt, i) => {
    const x =
      trendPoints.length <= 1
        ? padL + plotW / 2
        : padL + (i / (trendPoints.length - 1)) * plotW;
    const y =
      pt.value === null ? null : padT + plotH - (Math.max(0, Math.min(100, pt.value)) / 100) * plotH;
    return { ...pt, x, y };
  });

  const polylineSegments = useMemo(() => {
    const segments: string[] = [];
    let current: string[] = [];
    for (const d of plottedDots) {
      if (d.y !== null) {
        current.push(`${d.x.toFixed(1)},${d.y.toFixed(1)}`);
      } else if (current.length > 0) {
        if (current.length >= 2) segments.push(current.join(' '));
        current = [];
      }
    }
    if (current.length >= 2) segments.push(current.join(' '));
    return segments;
  }, [plottedDots]);

  const { verification } = data;
  const verdictLabel = isEn
    ? verification.verdict === 'improved'
      ? 'Verified improvement'
      : verification.verdict === 'regressed'
      ? 'Needs reinforcement'
      : verification.verdict === 'stable'
      ? 'Holding steady'
      : 'Collecting baseline'
    : verification.verdict === 'improved'
    ? '已验证改善'
    : verification.verdict === 'regressed'
    ? '仍需强化'
    : verification.verdict === 'stable'
    ? '持平观察'
    : '待采集样本';

  return (
    <section
      className="longitudinal-section"
      aria-label={isEn ? 'Longitudinal 5-axis competency and cross-week verification' : '五维纵向能力评估与跨周验证'}
    >
      {data.weeks.length > 0 && activePoint && (
        <div className="report-card longitudinal-card">
          <div className="longitudinal-header">
            <div>
              <p className="longitudinal-kicker">
                {isEn
                  ? 'Longitudinal Competency · Beyond single-game accuracy'
                  : '长期能力档案 · 区别于单局准确度的五维能力体系'}
              </p>
              <h2>{isEn ? '5-Axis Competency Radar & Weekly Trend' : '五维能力雷达与周环比趋势'}</h2>
            </div>
            <div className="longitudinal-overall">
              <span className="longitudinal-overall-label">
                {isEn
                  ? `Week of ${formatShortDate(activePoint.weekStart)} Index`
                  : `${formatShortDate(activePoint.weekStart)} 周综合指数`}
              </span>
              <div className="longitudinal-overall-value">
                <strong>{overallCurrent ?? '—'}</strong>
                <span className={`longitudinal-delta ${overallDeltaMeta.tone}`}>
                  {overallDeltaMeta.text}
                </span>
              </div>
            </div>
          </div>

          <div className="longitudinal-grid">
            {/* Left: 5-Axis Radar + Breakdown */}
            <div className="longitudinal-radar-col">
              <div className="longitudinal-radar-wrap">
                <svg
                  viewBox={`0 0 ${radarSize} ${radarSize}`}
                  className="longitudinal-radar-svg"
                  role="img"
                  aria-label={isEn ? '5-axis competency radar chart' : '五维能力雷达图'}
                >
                  {[25, 50, 75, 100].map((level) => {
                    const ring = LONGITUDINAL_AXIS_ORDER.map((_, idx) => {
                      const p = polarPoint(cx, cy, (maxR * level) / 100, idx, 5);
                      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                    }).join(' ');
                    return (
                      <polygon
                        key={level}
                        points={ring}
                        fill="none"
                        stroke="rgba(255,255,255,0.09)"
                        strokeWidth={level === 100 ? 1.1 : 0.8}
                      />
                    );
                  })}

                  {LONGITUDINAL_AXIS_ORDER.map((axis, idx) => {
                    const outer = polarPoint(cx, cy, maxR, idx, 5);
                    const labelPt = polarPoint(cx, cy, maxR + 22, idx, 5);
                    const anchor =
                      Math.abs(labelPt.x - cx) < 12
                        ? 'middle'
                        : labelPt.x > cx
                        ? 'start'
                        : 'end';
                    return (
                      <g key={axis}>
                        <line
                          x1={cx}
                          y1={cy}
                          x2={outer.x}
                          y2={outer.y}
                          stroke="rgba(255,255,255,0.08)"
                          strokeWidth="0.9"
                        />
                        <text
                          x={labelPt.x}
                          y={labelPt.y + 4}
                          textAnchor={anchor}
                          className="radar-axis-label"
                        >
                          {isEn ? AXIS_LABELS[axis].en : AXIS_LABELS[axis].zh}
                        </text>
                      </g>
                    );
                  })}

                  {prevPoint && (
                    <polygon
                      points={polygonPoints(prevPoint.scores, cx, cy, maxR)}
                      fill="rgba(148, 163, 184, 0.08)"
                      stroke="rgba(148, 163, 184, 0.55)"
                      strokeWidth="1.4"
                      strokeDasharray="4 3"
                    />
                  )}

                  <polygon
                    points={polygonPoints(activePoint.scores, cx, cy, maxR)}
                    fill="rgba(212, 175, 55, 0.22)"
                    stroke="#e6cd7d"
                    strokeWidth="2"
                  />

                  {LONGITUDINAL_AXIS_ORDER.map((axis, idx) => {
                    const val = activePoint.scores[axis];
                    if (val === null) return null;
                    const pt = polarPoint(cx, cy, (maxR * Math.max(8, val)) / 100, idx, 5);
                    return (
                      <circle
                        key={axis}
                        cx={pt.x}
                        cy={pt.y}
                        r="3.4"
                        fill="#f4de94"
                        stroke="#151820"
                        strokeWidth="1.2"
                      />
                    );
                  })}
                </svg>

                <div className="radar-legend">
                  <span className="radar-legend-item">
                    <i className="legend-swatch current" />
                    {isEn
                      ? `Selected (${formatShortDate(activePoint.weekStart)})`
                      : `所选周 (${formatShortDate(activePoint.weekStart)})`}
                  </span>
                  {prevPoint && (
                    <span className="radar-legend-item">
                      <i className="legend-swatch prev" />
                      {isEn
                        ? `Previous (${formatShortDate(prevPoint.weekStart)})`
                        : `上一周 (${formatShortDate(prevPoint.weekStart)})`}
                    </span>
                  )}
                </div>
              </div>

              <div className="longitudinal-axis-list">
                {activeAxes.map((axis) => {
                  const meta = AXIS_LABELS[axis.id];
                  const d = formatDelta(axis.delta);
                  const desc = isEn ? meta.descEn : meta.descZh;
                  return (
                    <div key={axis.id} className="longitudinal-axis-row" title={desc}>
                      <div className="longitudinal-axis-name">
                        <strong>{isEn ? meta.en : meta.zh}</strong>
                        <span>{desc}</span>
                      </div>
                      <div className="longitudinal-axis-metrics">
                        <span className="longitudinal-axis-score">
                          {axis.current !== null ? axis.current : isEn ? 'N/A' : '待采集'}
                        </span>
                        <span className={`longitudinal-delta ${d.tone}`}>{d.text}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Multi-Week Trend Curve */}
            <div className="longitudinal-trend-col">
              <div className="longitudinal-trend-head">
                <h3>
                  {isEn
                    ? `Week-over-Week Trend (${data.weeks.length} wks)`
                    : `周环比趋势曲线（近 ${data.weeks.length} 周）`}
                </h3>
                <div
                  className="longitudinal-metric-tabs"
                  role="tablist"
                  aria-label={isEn ? 'Select trend axis' : '选择趋势维度'}
                >
                  {trendOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={trendMetric === opt.id}
                      className={`longitudinal-metric-tab${trendMetric === opt.id ? ' active' : ''}`}
                      onClick={() => setTrendMetric(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="longitudinal-trend-wrap">
                {validTrendPoints.length === 0 ? (
                  <p className="report-muted">
                    {isEn
                      ? 'Not enough weekly samples for this dimension yet. Sync games with clock tags or blunder vault reviews to plot the curve.'
                      : '该维度暂无足够周样本，同步更多带时钟标签或错题记录的对局后自动绘出。'}
                  </p>
                ) : (
                  <svg
                    viewBox={`0 0 ${trendW} ${trendH}`}
                    className="longitudinal-trend-svg"
                    role="img"
                    aria-label={isEn ? 'Multi-week competency trend chart' : '多周能力变化趋势折线图'}
                  >
                    {[20, 40, 60, 80, 100].map((tick) => {
                      const y = padT + plotH - (tick / 100) * plotH;
                      return (
                        <g key={tick}>
                          <line
                            x1={padL}
                            y1={y}
                            x2={trendW - padR}
                            y2={y}
                            stroke={
                              tick === 60
                                ? 'rgba(212, 175, 55, 0.24)'
                                : 'rgba(255, 255, 255, 0.06)'
                            }
                            strokeDasharray={tick === 60 ? '4 4' : undefined}
                          />
                          <text x={padL - 8} y={y + 3.5} textAnchor="end" className="trend-tick-label">
                            {tick}
                          </text>
                        </g>
                      );
                    })}

                    {polylineSegments.map((pts, idx) => (
                      <polyline
                        key={idx}
                        fill="none"
                        stroke="#e6cd7d"
                        strokeWidth="2.2"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        points={pts}
                      />
                    ))}

                    {plottedDots.map((dot) => {
                      const clickable = Boolean(onSelectWeek);
                      return (
                        <g
                          key={dot.weekStart}
                          className={clickable ? 'trend-dot-group clickable' : 'trend-dot-group'}
                          role={clickable ? 'button' : undefined}
                          tabIndex={clickable ? 0 : undefined}
                          aria-label={
                            clickable
                              ? isEn
                                ? `Inspect week of ${dot.label}: score ${dot.value ?? 'N/A'}`
                                : `查看 ${dot.label} 周报告：${dot.value ?? '待采集'} 分`
                              : undefined
                          }
                          onClick={() => onSelectWeek?.(dot.weekStart)}
                          onKeyDown={(e) => {
                            if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault();
                              onSelectWeek?.(dot.weekStart);
                            }
                          }}
                        >
                          <text
                            x={dot.x}
                            y={trendH - 8}
                            textAnchor="middle"
                            className={`trend-x-label${dot.isSelected ? ' active' : ''}`}
                          >
                            {dot.label}
                          </text>
                          {dot.y !== null && (
                            <>
                              <circle
                                cx={dot.x}
                                cy={dot.y}
                                r={11}
                                fill="transparent"
                              />
                              <circle
                                cx={dot.x}
                                cy={dot.y}
                                r={dot.isSelected ? 5.2 : 3.6}
                                fill={dot.isSelected ? '#f4de94' : '#c9a63e'}
                                stroke="#13161e"
                                strokeWidth="1.5"
                                className="trend-dot-circle"
                              >
                                <title>
                                  {isEn
                                    ? `${dot.label}: ${dot.value} pts (click to open week)`
                                    : `${dot.label}: ${dot.value} 分（点击切换该周）`}
                                </title>
                              </circle>
                              {(dot.isSelected || plottedDots.length <= 6) && (
                                <text
                                  x={dot.x}
                                  y={dot.y - 9}
                                  textAnchor="middle"
                                  className="trend-point-val"
                                >
                                  {dot.value}
                                </text>
                              )}
                            </>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                )}
              </div>
              <p className="longitudinal-footnote">
                {isEn
                  ? 'Scores are derived solely from synced games, clock discipline, and SRS reviews. Click any week point to jump to its report.'
                  : '评分仅来源于已同步对局、时钟纪律与错题复训记录；点击趋势节点可直接切换对应周报。'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Cross-Week Proof of Learning Card */}
      <div className="report-card verification-card">
        <div className="verification-head">
          <div>
            <p className="longitudinal-kicker">
              {isEn
                ? 'Cross-Week Proof · From practiced to mastered in real games'
                : '跨周闭环验证 · 从“练过”到“学会”的实战复发率追踪'}
            </p>
            <h3>{isEn ? verification.headlineEn : verification.headlineZh}</h3>
          </div>
          <span className={`verification-status ${verification.verdict}`}>{verdictLabel}</span>
        </div>

        <p className="verification-detail">
          {isEn ? verification.detailEn : verification.detailZh}
        </p>

        {verification.baselineRecurrenceRate !== null &&
          verification.recentRecurrenceRate !== null && (
            <div className="verification-bars">
              <div className="verification-bar-row">
                <div className="verification-bar-meta">
                  <span>
                    {isEn
                      ? `Baseline recurrence (~2 wks ago · ${verification.baselineGamesCount} games)`
                      : `前期基线复发率（约两周前 · ${verification.baselineGamesCount} 盘）`}
                  </span>
                  <strong>
                    {Math.round(verification.baselineRecurrenceRate * 100)}%（
                    {verification.baselineMistakeCount}/{verification.baselineGamesCount}）
                  </strong>
                </div>
                <div className="verification-bar-track">
                  <div
                    className="verification-bar-fill baseline"
                    style={{
                      width: `${Math.max(4, Math.round(verification.baselineRecurrenceRate * 100))}%`,
                    }}
                  />
                </div>
              </div>

              <div className="verification-bar-row">
                <div className="verification-bar-meta">
                  <span>
                    {isEn
                      ? `Recent recurrence (last ${verification.recentGamesCount} Chess.com / Lichess games)`
                      : `最近实战复发率（近 ${verification.recentGamesCount} 盘 Chess.com / Lichess）`}
                  </span>
                  <strong>
                    {Math.round(verification.recentRecurrenceRate * 100)}%（
                    {verification.recentMistakeCount}/{verification.recentGamesCount}）
                  </strong>
                </div>
                <div className="verification-bar-track">
                  <div
                    className={`verification-bar-fill recent ${verification.verdict}`}
                    style={{
                      width: `${Math.max(4, Math.round(verification.recentRecurrenceRate * 100))}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          )}

        <div className="verification-actions no-print">
          <a className="report-plan-launch" href={verification.recommendedLaunchUrl}>
            {isEn ? 'Reinforce in 3D →' : '去 3D 专项巩固 →'}
          </a>
          <a
            className="report-plan-launch"
            href="/?launch=vision&title=OTB%203D%20盲区视觉小练习"
          >
            {isEn
              ? 'Start OTB 3D Vision Drill (Knights / Diagonals) →'
              : '启动 OTB 3D 视觉练习（马步 / 长斜线） →'}
          </a>
        </div>
      </div>
    </section>
  );
}
