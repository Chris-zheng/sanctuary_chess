import React, { useState } from 'react';
import type { VisionChallenge, VisionDrillCategory } from '../../shared/otbVisionDrill';
import { type Locale, UI_TEXT } from '../i18n/locale';

export interface DeliberateCandidateState {
  fromR: number;
  fromC: number;
  toR: number;
  toC: number;
  fromSq: string;
  toSq: string;
  pieceType: string;
  isCapture: boolean;
  threatR: number | null;
  threatC: number | null;
  threatSq: string | null;
  threatPieceLabel: string | null;
  attackerSquares: string[];
  threatTargetSquares: string[];
  opponentThreatCount: number;
  markedIsRealThreat: boolean;
}

export interface VisionDrillUiState {
  active: boolean;
  category?: VisionDrillCategory;
  challenge?: VisionChallenge | null;
  foundSquares?: string[];
  wrongSquares?: string[];
  revealed?: boolean;
  solvedCount?: number;
  streak?: number;
  attempts?: number;
  avgReactionMs?: number | null;
  lastFeedback?: 'hit' | 'miss' | 'completed' | 'revealed' | null;
}

interface OtbVisionOverlayProps {
  locale: Locale;
  deliberateCandidate: DeliberateCandidateState | null;
  visionDrill: VisionDrillUiState | undefined;
  onConfirmDeliberate: () => void;
  onCancelDeliberate: () => void;
  onStartVisionCategory: (cat: VisionDrillCategory) => void;
  onNextVision: () => void;
  onRevealVision: () => void;
  onStopVision: () => void;
}

export const OtbVisionOverlay: React.FC<OtbVisionOverlayProps> = ({
  locale,
  deliberateCandidate,
  visionDrill,
  onConfirmDeliberate,
  onCancelDeliberate,
  onStartVisionCategory,
  onNextVision,
  onRevealVision,
  onStopVision,
}) => {
  const [showHint, setShowHint] = useState(false);
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];

  // Mode 1: 3D Blind-Spot Vision Drill Dock
  if (visionDrill?.active && visionDrill.challenge) {
    const ch = visionDrill.challenge;
    const found = visionDrill.foundSquares ?? [];
    const total = ch.targetSquares.length;
    const isCompleted = found.length >= total;
    const cat = visionDrill.category ?? 'mixed';
    const avgSec =
      visionDrill.avgReactionMs !== null && visionDrill.avgReactionMs !== undefined
        ? `${(visionDrill.avgReactionMs / 1000).toFixed(1)}s`
        : '—';

    return (
      <div
        className="otb-dock otb-vision-dock"
        id="otb-vision-dock"
        role="region"
        aria-label={t.otbVisionTitle}
      >
        <div className="otb-dock-top">
          <div className="otb-dock-title-group">
            <span className="otb-dock-kicker">{t.otbVisionTitle}</span>
            <div className="otb-cat-tabs" role="tablist" aria-label={t.otbVisionTitle}>
              {(['mixed', 'knight', 'diagonal'] as VisionDrillCategory[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={cat === mode}
                  className={`otb-cat-btn ${cat === mode ? 'active' : ''}`}
                  onClick={() => {
                    setShowHint(false);
                    onStartVisionCategory(mode);
                  }}
                >
                  {mode === 'mixed'
                    ? t.otbVisionMixed
                    : mode === 'knight'
                    ? t.otbVisionKnight
                    : t.otbVisionDiagonal}
                </button>
              ))}
            </div>
          </div>

          <div className="otb-vision-stats">
            <span>
              {t.otbVisionProgress}: <strong>{found.length}/{total}</strong>
            </span>
            <span>
              {t.otbVisionSolved}: <strong>{visionDrill.solvedCount ?? 0}</strong>
            </span>
            <span>
              {t.otbVisionStreak}: <strong>{visionDrill.streak ?? 0}</strong>
            </span>
            <span>
              {t.otbVisionAvgTime}: <strong>{avgSec}</strong>
            </span>
          </div>
        </div>

        <p className="otb-dock-prompt">{isEn ? ch.promptEn : ch.promptZh}</p>

        {showHint && <p className="otb-dock-hint">{isEn ? ch.hintEn : ch.hintZh}</p>}

        <div className="otb-dock-foot">
          <div className={`otb-feedback-line tone-${visionDrill.lastFeedback || 'idle'}`}>
            {isCompleted
              ? t.otbVisionCompletedMsg(ch.targetSquares.join(', '))
              : visionDrill.revealed
              ? t.otbVisionRevealedMsg(ch.targetSquares.join(', '))
              : visionDrill.lastFeedback === 'miss'
              ? t.otbVisionMissMsg
              : visionDrill.lastFeedback === 'hit'
              ? t.otbVisionHitMsg(total - found.length)
              : t.otbVisionIdleMsg}
          </div>

          <div className="otb-dock-actions">
            {!isCompleted && !visionDrill.revealed && (
              <>
                <button
                  type="button"
                  className="otb-btn"
                  onClick={() => setShowHint((v) => !v)}
                >
                  {t.otbVisionHintBtn}
                </button>
                <button type="button" className="otb-btn" onClick={onRevealVision}>
                  {t.otbVisionRevealBtn}
                </button>
              </>
            )}
            <button
              type="button"
              className="otb-btn primary"
              id="btn-otb-vision-next"
              onClick={() => {
                setShowHint(false);
                onNextVision();
              }}
            >
              {t.otbVisionNextBtn}
            </button>
            <button
              type="button"
              className="otb-btn subtle"
              id="btn-otb-vision-exit"
              onClick={() => {
                setShowHint(false);
                onStopVision();
              }}
            >
              {t.otbVisionExitBtn}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Mode 2: Deliberate Pre-Move Threat Check Bar
  if (deliberateCandidate) {
    const moveText = `${deliberateCandidate.fromSq} → ${deliberateCandidate.toSq}`;
    const hasMarked = Boolean(deliberateCandidate.threatSq);

    return (
      <div
        className="otb-dock otb-deliberate-dock"
        id="otb-deliberate-dock"
        role="region"
        aria-label={t.otbDeliberateLabel}
      >
        <div className="otb-dock-top">
          <span className="otb-dock-kicker">{t.otbDeliberateLabel}</span>
          <strong className="otb-candidate-move">{moveText}</strong>
        </div>

        <p className="otb-dock-prompt">
          {!hasMarked
            ? t.otbDeliberatePrompt
            : deliberateCandidate.markedIsRealThreat
            ? t.otbDeliberateThreatConfirmed(
                deliberateCandidate.threatSq!,
                deliberateCandidate.threatPieceLabel
              )
            : t.otbDeliberateThreatQuiet(
                deliberateCandidate.threatSq!,
                deliberateCandidate.opponentThreatCount
              )}
        </p>

        <div className="otb-dock-foot">
          <span className="otb-feedback-line tone-idle">
            {deliberateCandidate.opponentThreatCount > 0
              ? t.otbDeliberateThreatSummary(deliberateCandidate.opponentThreatCount)
              : t.otbDeliberateNoDirectCapture}
          </span>
          <div className="otb-dock-actions">
            <button
              type="button"
              className="otb-btn subtle"
              id="btn-deliberate-cancel"
              onClick={onCancelDeliberate}
            >
              {t.otbDeliberateRethink}
            </button>
            <button
              type="button"
              className="otb-btn primary"
              id="btn-deliberate-confirm"
              onClick={onConfirmDeliberate}
            >
              {t.otbDeliberateConfirm}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
};
