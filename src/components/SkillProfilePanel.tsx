import React, { useMemo } from 'react';
import {
  computeSkillProfile,
  type SkillDimensionId,
  type SkillPrescription,
} from '../../shared/skillProfile';
import type { MistakeCard } from '../../shared/srs';
import type { MatchRecord } from '../data/matchRecords';
import type { Locale } from '../i18n/locale';
import './SkillProfilePanel.css';

interface SkillProfilePanelProps {
  matches: MatchRecord[];
  mistakeCards: MistakeCard[];
  locale: Locale;
  onLaunchPrescription: (prescription: SkillPrescription, dimensionId: SkillDimensionId) => void;
  onOpenHistory: () => void;
  onOpenMistakes: () => void;
}

const DIM_LABELS: Record<
  SkillDimensionId,
  { zh: string; en: string; ctaZh: string; ctaEn: string }
> = {
  opening: {
    zh: '开局纪律',
    en: 'Opening',
    ctaZh: '开局陪练',
    ctaEn: 'Drill Openings',
  },
  tactics: {
    zh: '战术敏锐',
    en: 'Tactics',
    ctaZh: '专项练战术',
    ctaEn: 'Train Tactics',
  },
  endgame: {
    zh: '残局转化',
    en: 'Endgame',
    ctaZh: '进入残局课',
    ctaEn: 'Endgame Drill',
  },
  composure: {
    zh: '用时与心态',
    en: 'Composure',
    ctaZh: '抗压稳健练',
    ctaEn: 'Defense Drill',
  },
  consistency: {
    zh: '对抗稳定',
    en: 'Consistency',
    ctaZh: '均衡实战',
    ctaEn: 'Balanced Match',
  },
};

function radarPoint(index: number, total: number, ratio: number, cx: number, cy: number, radius: number) {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / total;
  return {
    x: cx + Math.cos(angle) * radius * ratio,
    y: cy + Math.sin(angle) * radius * ratio,
  };
}

export const SkillProfilePanel: React.FC<SkillProfilePanelProps> = ({
  matches,
  mistakeCards,
  locale,
  onLaunchPrescription,
  onOpenHistory,
  onOpenMistakes,
}) => {
  const isEn = locale === 'en';

  const profile = useMemo(
    () =>
      computeSkillProfile({
        matches,
        mistakes: mistakeCards,
      }),
    [matches, mistakeCards]
  );

  const scoredCount = profile.dimensions.filter((d) => d.score !== null).length;
  const weakestDim = profile.weakestId
    ? profile.dimensions.find((d) => d.id === profile.weakestId) || null
    : null;

  // Radar SVG geometry
  const cx = 145;
  const cy = 138;
  const maxR = 86;
  const ringLevels = [0.25, 0.5, 0.75, 1.0];
  const n = profile.dimensions.length;

  const dataPolygonPoints = profile.dimensions
    .map((dim, idx) => {
      const ratio = dim.score !== null ? Math.max(0.08, dim.score / 100) : 0.08;
      const pt = radarPoint(idx, n, ratio, cx, cy, maxR);
      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    })
    .join(' ');

  if (scoredCount === 0) {
    return (
      <div className="sp-panel">
        <div className="sp-empty-card">
          <h4>{isEn ? '5-Axis Competency Profile Needs Real Games' : '五维棋力画像待采集数据'}</h4>
          <p>
            {isEn
              ? 'Scores are computed strictly from your analyzed Stockfish reviews and Blunder Vault cards—never fabricated. Analyze at least one match or review your mistake cards to unlock your radar.'
              : '五维棋力画像完全基于你的真实 Stockfish 复盘记录与实战错题本计算，不会生成虚构分数。完成并复盘至少 1 局对局，或在错题本导入实战错题后即可点亮画像。'}
          </p>
          <div className="sp-empty-actions">
            <button type="button" className="hud-btn primary" onClick={onOpenHistory}>
              {isEn ? 'Go to Match History' : '前往对战记录复盘'}
            </button>
            <button type="button" className="hud-btn" onClick={onOpenMistakes}>
              {isEn ? 'Open Blunder Vault' : '打开实战错题本'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="sp-panel">
      <div className="sp-header-row">
        <div className="sp-header-copy">
          <h3 className="sp-header-title">
            {isEn ? '5-Axis Chess Competency Profile' : '五维棋力画像（全真实数据驱动）'}
          </h3>
          <p className="sp-header-sub">
            {isEn
              ? `${profile.analyzedMatchCount} analyzed / ${profile.totalMatchCount} total matches · ${profile.mistakeCount} blunder cards (${profile.masteredMistakeCount} mastered)`
              : `已复盘 ${profile.analyzedMatchCount} / ${profile.totalMatchCount} 局 · 错题本 ${profile.mistakeCount} 题（已掌握 ${profile.masteredMistakeCount} 题）`}
          </p>
        </div>
        <div className="sp-overall-box">
          <span className="sp-overall-label">{isEn ? 'OVERALL' : '综合评估'}</span>
          <span className="sp-overall-val">
            {profile.overallScore !== null ? profile.overallScore : '—'}
          </span>
        </div>
      </div>

      <div className="sp-grid">
        <div className="sp-radar-card">
          <svg
            viewBox="0 0 290 276"
            className="sp-radar-svg"
            role="img"
            aria-label={isEn ? 'Five-axis chess competency radar chart' : '五维棋力雷达图'}
          >
            {/* Concentric guide pentagons */}
            {ringLevels.map((lvl) => {
              const pts = profile.dimensions
                .map((_, idx) => {
                  const pt = radarPoint(idx, n, lvl, cx, cy, maxR);
                  return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                })
                .join(' ');
              return (
                <polygon
                  key={lvl}
                  points={pts}
                  fill="none"
                  stroke="rgba(212, 175, 55, 0.2)"
                  strokeWidth={lvl === 1 ? 1.2 : 0.8}
                  strokeDasharray={lvl === 1 ? undefined : '3 3'}
                />
              );
            })}

            {/* Axis spokes */}
            {profile.dimensions.map((dim, idx) => {
              const outer = radarPoint(idx, n, 1, cx, cy, maxR);
              return (
                <line
                  key={`spoke-${dim.id}`}
                  x1={cx}
                  y1={cy}
                  x2={outer.x}
                  y2={outer.y}
                  stroke="rgba(212, 175, 55, 0.18)"
                  strokeWidth={0.9}
                />
              );
            })}

            {/* Data polygon (only fill when >= 2 axes have scores) */}
            {scoredCount >= 2 && (
              <polygon
                points={dataPolygonPoints}
                fill="rgba(212, 175, 55, 0.22)"
                stroke="#f5d76e"
                strokeWidth={2}
                strokeLinejoin="round"
              />
            )}

            {/* Data vertices */}
            {profile.dimensions.map((dim, idx) => {
              if (dim.score === null) return null;
              const ratio = Math.max(0.08, dim.score / 100);
              const pt = radarPoint(idx, n, ratio, cx, cy, maxR);
              const isWeak = dim.id === profile.weakestId && scoredCount >= 2;
              return (
                <circle
                  key={`pt-${dim.id}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={isWeak ? 5 : 4}
                  fill={isWeak ? '#f59e0b' : '#f5d76e'}
                  stroke="#0c0f16"
                  strokeWidth={1.5}
                />
              );
            })}

            {/* Axis labels */}
            {profile.dimensions.map((dim, idx) => {
              const labelPt = radarPoint(idx, n, 1.28, cx, cy, maxR);
              const meta = DIM_LABELS[dim.id];
              const anchor =
                Math.abs(labelPt.x - cx) < 10
                  ? 'middle'
                  : labelPt.x > cx
                  ? 'start'
                  : 'end';
              return (
                <g key={`lbl-${dim.id}`}>
                  <text
                    x={labelPt.x}
                    y={labelPt.y - 3}
                    textAnchor={anchor}
                    className="sp-radar-axis-label"
                  >
                    {isEn ? meta.en : meta.zh}
                  </text>
                  <text
                    x={labelPt.x}
                    y={labelPt.y + 11}
                    textAnchor={anchor}
                    className={`sp-radar-axis-score ${dim.score === null ? 'is-empty' : ''}`}
                  >
                    {dim.score !== null ? `${dim.score}` : isEn ? 'Pending' : '待采集'}
                  </text>
                </g>
              );
            })}
          </svg>

          {weakestDim && (
            <div className="sp-prescription-box">
              <span className="sp-prescription-kicker">
                {isEn ? 'PRIORITY FOCUS' : '当前优先补强项'}
              </span>
              <p className="sp-prescription-text">
                {isEn
                  ? `${DIM_LABELS[weakestDim.id].en} (${weakestDim.score}/100) is your highest-leverage area right now.`
                  : `「${DIM_LABELS[weakestDim.id].zh}」（${weakestDim.score} 分）是目前最值得优先突破的短板。`}
              </p>
              <button
                type="button"
                className="sp-primary-cta"
                onClick={() => onLaunchPrescription(weakestDim.prescription, weakestDim.id)}
              >
                {isEn
                  ? `Launch ${DIM_LABELS[weakestDim.id].ctaEn} →`
                  : `一键启动「${DIM_LABELS[weakestDim.id].ctaZh}」→`}
              </button>
            </div>
          )}
        </div>

        <div className="sp-breakdown-list">
          {profile.dimensions.map((dim) => {
            const meta = DIM_LABELS[dim.id];
            const isWeak = dim.id === profile.weakestId && scoredCount >= 2;
            const isLow = dim.score !== null && dim.score < 68;
            return (
              <div key={dim.id} className={`sp-dim-row ${isWeak ? 'is-weakest' : ''}`}>
                <div className="sp-dim-top">
                  <div className="sp-dim-name-wrap">
                    <span className="sp-dim-name">{isEn ? meta.en : meta.zh}</span>
                    {isWeak && (
                      <span className="sp-dim-note">
                        {isEn ? 'Priority' : '优先补强'}
                      </span>
                    )}
                  </div>
                  <span className={`sp-dim-score ${dim.score === null ? 'is-empty' : ''}`}>
                    {dim.score !== null ? `${dim.score} / 100` : isEn ? 'No data yet' : '待采集'}
                  </span>
                </div>
                <div className="sp-bar-track" aria-hidden="true">
                  <div
                    className={`sp-bar-fill ${isLow ? 'is-low' : ''}`}
                    style={{ width: `${dim.score ?? 0}%` }}
                  />
                </div>
                <div className="sp-dim-foot">
                  <span className="sp-dim-evidence">
                    {isEn ? dim.evidenceEn : dim.evidenceZh}
                  </span>
                  <button
                    type="button"
                    className="sp-dim-cta"
                    onClick={() => onLaunchPrescription(dim.prescription, dim.id)}
                  >
                    {isEn ? meta.ctaEn : meta.ctaZh} →
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
