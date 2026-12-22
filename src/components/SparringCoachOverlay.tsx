import React, { useEffect, useRef, useState } from 'react';
import type {
  SparringDecision,
  SparringInterventionMode,
  SparringSeverity,
  SparringStrictness,
} from '../../shared/sparringCoach';
import type { OpponentThreatAnalysis } from '../../shared/tacticalAnalyzer';
import type { CoachDeepExplanation } from '../../shared/coachExplain';
import { getOpeningCourseById } from '../../shared/openingCourses';
import { fetchCoachDeepExplanation } from '../data/coachExplainClient';
import { type Locale, UI_TEXT } from '../i18n/locale';

export interface SparringPromptState {
  stage: 1 | 2;
  decision: SparringDecision;
  fenBefore: string;
  fenAfter: string;
  ply: number;
  savedToVault: boolean;
  verifiedDeep?: boolean;
}

export interface SparringTimelineDot {
  ply: number;
  san: string;
  moverColor: 'w' | 'b';
  severity: SparringSeverity;
  hasThreat?: boolean;
}

export interface SparringReviewEntry {
  ply: number;
  fenBefore: string;
  fenAfter: string;
  uci: string;
  san: string;
  moverColor: 'w' | 'b';
  decision: SparringDecision | null;
  verifiedDeep?: boolean;
  savedToVault?: boolean;
  opponentThreat?: OpponentThreatAnalysis | null;
}

export interface SparringUiState {
  enabled: boolean;
  strictness: SparringStrictness;
  intervention?: SparringInterventionMode;
  threatRadar?: boolean;
  checking: boolean;
  prompt: SparringPromptState | null;
  retrying: boolean;
  demoActive?: boolean;
  demoStepLabel?: string;
  opponentThreat?: OpponentThreatAnalysis | null;
  showingThreatArrow?: boolean;
  manualHintSq?: string | null;
  canPullHint?: boolean;
  reviewPly?: number | null;
  totalPlies?: number;
  timeline?: SparringTimelineDot[];
  reviewEntry?: SparringReviewEntry | null;
  praise: { textZh: string; textEn: string; seq: number } | null;
  stats: {
    prompts: number;
    selfCorrected: number;
    acceptedBest: number;
    savedMistakes: number;
  };
}

export interface OpeningCourseUiState {
  active: boolean;
  courseId?: string | null;
  blindMode?: boolean;
  stepIndex?: number;
  completed?: boolean;
  mistakesTotal?: number;
  mistakesOnStep?: number;
  hintRevealed?: boolean;
  feedbackKind?: 'idle' | 'info' | 'correct' | 'hint' | 'trap' | 'completed';
  feedbackZh?: string;
  feedbackEn?: string;
  expectedUci?: string | null;
}

interface SparringCoachOverlayProps {
  locale: Locale;
  userElo: number;
  playerColor?: string;
  sparring: SparringUiState | undefined;
  openingCourse: OpeningCourseUiState | undefined;
  onRetryMove: () => void;
  onRevealBest: () => void;
  onAcceptBest: () => void;
  onKeepMove: () => void;
  onDemoRefutation: () => void;
  onToggleThreatArrow: () => void;
  onDismissThreat: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onStepToPly: (ply: number) => void;
  onExitReview: () => void;
  onRetryFromReview: () => void;
  onRevealLiveHint: () => void;
  onSaveToMistakeVault: (prompt: SparringPromptState) => void;
  onRevealOpeningHint: () => void;
  onToggleOpeningBlind: () => void;
  onReplayOpeningCourse: (courseId: string, blindMode: boolean) => void;
  onContinueOpeningIntoSparring: () => void;
  onStopOpeningCourse: () => void;
}

export const SparringCoachOverlay: React.FC<SparringCoachOverlayProps> = ({
  locale,
  userElo,
  playerColor = 'w',
  sparring,
  openingCourse,
  onRetryMove,
  onRevealBest,
  onAcceptBest,
  onKeepMove,
  onDemoRefutation,
  onToggleThreatArrow,
  onDismissThreat,
  onStepBack,
  onStepForward,
  onStepToPly,
  onExitReview,
  onRetryFromReview,
  onRevealLiveHint,
  onSaveToMistakeVault,
  onRevealOpeningHint,
  onToggleOpeningBlind,
  onReplayOpeningCourse,
  onContinueOpeningIntoSparring,
  onStopOpeningCourse,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];
  const [visiblePraiseSeq, setVisiblePraiseSeq] = useState<number>(0);
  const [deepExplain, setDeepExplain] = useState<CoachDeepExplanation | null>(null);
  const [deepLoading, setDeepLoading] = useState<boolean>(false);
  // On-demand Pull Coach level in quiet / blunder_only mode: 0 = closed, 1 = non-spoiler clue, 2 = full threat reveal
  const [pullCoachLevel, setPullCoachLevel] = useState<0 | 1 | 2>(0);
  const deepAbortRef = useRef<AbortController | null>(null);

  const activeDecisionContext = sparring?.prompt
    ? {
        fenBefore: sparring.prompt.fenBefore,
        decision: sparring.prompt.decision,
      }
    : sparring?.reviewEntry?.decision?.triggered
    ? {
        fenBefore: sparring.reviewEntry.fenBefore,
        decision: sparring.reviewEntry.decision,
      }
    : null;

  const promptKey = activeDecisionContext
    ? `${activeDecisionContext.fenBefore}|${activeDecisionContext.decision.playedUci}|${activeDecisionContext.decision.bestUci}|${locale}`
    : '';

  useEffect(() => {
    setDeepExplain(null);
    setDeepLoading(false);
    if (deepAbortRef.current) {
      deepAbortRef.current.abort();
      deepAbortRef.current = null;
    }
  }, [promptKey]);

  // Auto-close quiet pull popover whenever a new move is played or review mode starts
  useEffect(() => {
    setPullCoachLevel(0);
  }, [sparring?.totalPlies, sparring?.reviewPly, sparring?.prompt]);

  useEffect(() => {
    const seq = sparring?.praise?.seq ?? 0;
    if (!seq) return;
    setVisiblePraiseSeq(seq);
    const timer = window.setTimeout(() => {
      setVisiblePraiseSeq((cur) => (cur === seq ? 0 : cur));
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [sparring?.praise?.seq]);

  const handleAskMaster = async () => {
    if (!activeDecisionContext || deepLoading) return;
    if (deepExplain) {
      setDeepExplain(null);
      return;
    }
    if (deepAbortRef.current) deepAbortRef.current.abort();
    const ctrl = new AbortController();
    deepAbortRef.current = ctrl;
    setDeepLoading(true);
    try {
      const d = activeDecisionContext.decision;
      const result = await fetchCoachDeepExplanation(
        {
          fenBefore: activeDecisionContext.fenBefore,
          playedUci: d.playedUci,
          bestUci: d.bestUci,
          refutationPvUci: d.refutationPvUci || [],
          bestPvUci: d.bestPvUci || [],
          locale,
          severity: d.severity === 'none' ? 'mistake' : d.severity,
          userElo,
          winLossPct: d.winLossPct,
          evalBeforeCp: d.evalBeforeCp,
          evalAfterCp: d.evalAfterCp,
        },
        ctrl.signal,
      );
      if (!ctrl.signal.aborted) {
        setDeepExplain(result);
      }
    } catch {
      // Aborted or cancelled silently
    } finally {
      if (!ctrl.signal.aborted) {
        setDeepLoading(false);
      }
    }
  };

  // 1. Opening & Trap Course Mode Dock
  if (openingCourse?.active && openingCourse.courseId) {
    const course = getOpeningCourseById(openingCourse.courseId);
    if (!course) return null;

    const totalSteps = course.steps.length;
    const stepIndex = Math.min(totalSteps, openingCourse.stepIndex ?? 0);
    const completed = Boolean(openingCourse.completed);
    const blindMode = Boolean(openingCourse.blindMode);
    const mistakesTotal = openingCourse.mistakesTotal ?? 0;
    const feedbackKind = openingCourse.feedbackKind ?? 'info';
    const currentStep = course.steps[stepIndex];
    const isPlayersTurn =
      !completed &&
      currentStep &&
      (stepIndex % 2 === 0 ? 'w' : 'b') === course.playerSide;

    const feedbackText = isEn
      ? openingCourse.feedbackEn || course.taglineEn
      : openingCourse.feedbackZh || course.taglineZh;

    const nextIntentNote =
      !completed && !blindMode && isPlayersTurn && currentStep && feedbackKind !== 'trap' && feedbackKind !== 'hint'
        ? isEn
          ? currentStep.hintEn || currentStep.noteEn
          : currentStep.hintZh || currentStep.noteZh
        : null;

    return (
      <div
        className={`otb-dock sparring-dock ${completed ? 'is-completed' : ''} ${feedbackKind === 'trap' ? 'is-trap' : ''}`}
        role="region"
        aria-label={t.openingCourseTitle}
      >
        <div className="otb-dock-head">
          <div className="sparring-title-group">
            <span className="otb-dock-title">
              {isEn ? course.nameEn : course.nameZh}
            </span>
            <span className="sparring-meta-line">
              {course.eco} · {course.playerSide === 'w' ? t.playWhite : t.playBlack} ·{' '}
              {t.openingStepProgress(stepIndex, totalSteps)}
              {mistakesTotal > 0 ? ` · ${t.openingMistakesCount(mistakesTotal)}` : ''}
            </span>
          </div>
          <div className="otb-dock-actions">
            {!completed && (
              <button
                type="button"
                className={`otb-btn subtle ${blindMode ? 'active' : ''}`}
                onClick={onToggleOpeningBlind}
                aria-pressed={blindMode}
              >
                {blindMode ? t.openingBlindOn : t.openingBlindOff}
              </button>
            )}
            <button
              type="button"
              className="otb-btn subtle"
              onClick={onStopOpeningCourse}
            >
              {t.openingExitBtn}
            </button>
          </div>
        </div>

        <div className="sparring-progress-track" aria-hidden="true">
          <div
            className="sparring-progress-fill"
            style={{ width: `${Math.round((stepIndex / Math.max(1, totalSteps)) * 100)}%` }}
          />
        </div>

        <p
          className={`otb-dock-prompt ${
            feedbackKind === 'trap'
              ? 'tone-trap'
              : feedbackKind === 'correct' || completed
              ? 'tone-good'
              : ''
          }`}
        >
          {completed && <strong>{t.openingCompletedLabel}</strong>}
          {feedbackKind === 'trap' && <strong>{t.openingTrapAlertLabel}</strong>}
          {feedbackText}
        </p>

        {nextIntentNote && (
          <p className="otb-dock-hint">
            {t.openingNextCluePrefix}
            {nextIntentNote}
          </p>
        )}

        <div className="otb-dock-foot">
          <span className="otb-feedback-line">
            {completed
              ? t.openingReadyForSparringHint
              : isPlayersTurn
              ? t.openingYourTurnPrompt
              : t.openingOpponentReplying}
          </span>
          <div className="otb-dock-actions">
            {completed ? (
              <>
                <button
                  type="button"
                  id="btn-opening-continue-sparring"
                  className="otb-btn primary"
                  onClick={onContinueOpeningIntoSparring}
                >
                  {t.openingContinueSparringBtn}
                </button>
                <button
                  type="button"
                  className="otb-btn"
                  onClick={() => onReplayOpeningCourse(course.id, blindMode)}
                >
                  {t.openingReplayBtn}
                </button>
              </>
            ) : (
              <>
                {isPlayersTurn && (
                  <button
                    type="button"
                    id="btn-opening-reveal-hint"
                    className="otb-btn"
                    onClick={onRevealOpeningHint}
                  >
                    {t.openingShowArrowBtn}
                  </button>
                )}
                <button
                  type="button"
                  className="otb-btn subtle"
                  onClick={() => onReplayOpeningCourse(course.id, blindMode)}
                >
                  {t.openingRestartBtn}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 2. Live Guided Sparring Praise Toast (non-blocking)
  const praiseToast =
    sparring?.enabled &&
    sparring.praise &&
    visiblePraiseSeq === sparring.praise.seq &&
    !sparring.prompt &&
    sparring.reviewPly == null ? (
      <div className="sparring-praise-toast" role="status" aria-live="polite">
        {isEn ? sparring.praise.textEn : sparring.praise.textZh}
      </div>
    ) : null;

  // Helper to render the 3-part Grandmaster breakdown + Master card (shared between live Stage 2 & Read-Only Review)
  const renderGrandmasterBreakdown = (
    d: SparringDecision,
    demoActive: boolean,
    showMasterCard: boolean,
  ) => {
    const whyBad = isEn ? d.whyBadEn : d.whyBadZh;
    const oppPlan = isEn ? d.opponentPlanEn : d.opponentPlanZh;
    const whyBest = isEn ? d.whyBestEn : d.whyBestZh;
    const refutationLineStr =
      d.refutationPvSan && d.refutationPvSan.length > 0
        ? d.refutationPvSan.slice(0, 3).join(' → ')
        : '';

    return (
      <>
        {!demoActive && (
          <div className="sparring-gm-breakdown">
            <div className="sparring-gm-row tone-bad">
              <span className="sparring-gm-label">{t.sparringWhyBadHeading}</span>
              <p className="sparring-gm-text">
                {whyBad || (isEn ? d.stage2ExplanationEn : d.stage2ExplanationZh)}
              </p>
            </div>
            {oppPlan && (
              <div className="sparring-gm-row tone-opp">
                <span className="sparring-gm-label">
                  {t.sparringOppPlanHeading}
                  {refutationLineStr && <code className="sparring-line-code">{refutationLineStr}</code>}
                </span>
                <p className="sparring-gm-text">{oppPlan}</p>
              </div>
            )}
            {whyBest && (
              <div className="sparring-gm-row tone-best">
                <span className="sparring-gm-label">
                  {t.sparringWhyBestHeading}
                  <code className="sparring-line-code is-best">{d.bestSan}</code>
                </span>
                <p className="sparring-gm-text">{whyBest}</p>
              </div>
            )}
          </div>
        )}

        {!demoActive && showMasterCard && deepExplain && (
          <div className="sparring-master-card" role="region" aria-label={t.sparringAskMasterBtn}>
            <div className="sparring-master-head">
              <span className="sparring-master-title">{deepExplain.headline}</span>
              <span className="sparring-master-badge">
                {deepExplain.source === 'llm' || deepExplain.source === 'cache'
                  ? isEn
                    ? 'GM AI'
                    : '特级大师精讲'
                  : isEn
                  ? 'Engine Verified'
                  : '引擎战术精讲'}
              </span>
            </div>
            <p className="sparring-master-body">{deepExplain.whyMistake}</p>
            <p className="sparring-master-body">{deepExplain.opponentIntent}</p>
            <p className="sparring-master-body">{deepExplain.betterPlan}</p>
            <div className="sparring-master-rule">
              <strong>{t.sparringMasterTakeawayLabel}：</strong>
              {deepExplain.takeawayRule}
            </div>
          </div>
        )}
      </>
    );
  };

  // 3. In-Game Read-Only Step Review Dock (triggered by Prev / Next or clicking a ply dot)
  if (sparring && sparring.reviewPly !== null && sparring.reviewPly !== undefined) {
    const revPly = sparring.reviewPly;
    const totalPlies = sparring.totalPlies ?? 0;
    const entry = sparring.reviewEntry;
    const d = entry?.decision?.triggered ? entry.decision : null;
    const oppThreat = !d && entry?.opponentThreat?.hasThreat ? entry.opponentThreat : null;
    const demoActive = Boolean(sparring.demoActive);
    const hasRefutation = Boolean(d?.refutationPvUci && d.refutationPvUci.length > 0);
    const motifLabels = d ? (isEn ? d.motifLabelsEn || [] : d.motifLabelsZh || []) : [];
    const canRetryFromHere = Boolean(entry && entry.ply >= 1 && entry.moverColor === playerColor);
    const severityClass = d ? `severity-${d.severity}` : '';

    const severityText = d
      ? d.severity === 'blunder'
        ? t.sparringSevBlunder
        : d.severity === 'mistake'
        ? t.sparringSevMistake
        : t.sparringSevInaccuracy
      : '';

    return (
      <div
        className={`otb-dock sparring-dock sparring-gm-dock sparring-review-dock ${severityClass}`}
        role="region"
        aria-label={t.sparringReviewBadge}
      >
        <div className="otb-dock-head">
          <div className="sparring-title-group">
            <div className="sparring-title-row">
              <span className="sparring-review-badge">{t.sparringReviewBadge}</span>
              <span className="otb-dock-title">
                {revPly === 0
                  ? isEn
                    ? `Start (0/${totalPlies})`
                    : `开局 (0/${totalPlies})`
                  : d
                  ? `${isEn ? `Ply ${revPly}` : `第 ${revPly} 步`} · ${entry?.san} · ${severityText}`
                  : `${isEn ? `Ply ${revPly}` : `第 ${revPly} 步`} · ${entry?.san || ''}`}
              </span>
              {entry?.verifiedDeep && (
                <span className="sparring-verified-tag">{t.sparringVerifiedDeepTag}</span>
              )}
            </div>
            {d && (
              <span className="sparring-meta-line">
                {`${t.sparringPlayedLabel} ${d.playedSan} · ${t.sparringBestLabel} ${d.bestSan} · -${d.winLossPct.toFixed(1)}%`}
              </span>
            )}
          </div>

          <div className="sparring-review-nav">
            <button
              type="button"
              id="btn-review-step-back"
              className="otb-btn subtle"
              disabled={revPly <= 0}
              onClick={onStepBack}
            >
              ← {t.sparringStepBackBtn}
            </button>
            <button
              type="button"
              id="btn-review-step-forward"
              className="otb-btn subtle"
              onClick={onStepForward}
            >
              {t.sparringStepForwardBtn} →
            </button>
            <button
              type="button"
              id="btn-review-exit"
              className="otb-btn primary"
              onClick={onExitReview}
            >
              {t.sparringExitReviewBtn}
            </button>
          </div>
        </div>

        {motifLabels.length > 0 && (
          <div className="sparring-motif-row" aria-label="Tactical motifs">
            {motifLabels.slice(0, 3).map((label) => (
              <span key={label} className="sparring-motif-tag">
                {label}
              </span>
            ))}
          </div>
        )}

        {demoActive && sparring.demoStepLabel && (
          <div className="sparring-demo-banner" role="status" aria-live="polite">
            {sparring.demoStepLabel}
          </div>
        )}

        {d ? (
          renderGrandmasterBreakdown(d, demoActive, true)
        ) : oppThreat ? (
          <div className="sparring-gm-breakdown">
            <div className="sparring-gm-row tone-opp">
              <span className="sparring-gm-label">
                {isEn ? oppThreat.headlineEn : oppThreat.headlineZh}
              </span>
              <p className="sparring-gm-text">
                {isEn ? oppThreat.detailEn : oppThreat.detailZh}
              </p>
            </div>
          </div>
        ) : (
          <p className="otb-dock-prompt">
            {revPly === 0 || !entry
              ? t.sparringReviewStartPos
              : entry.moverColor === playerColor
              ? t.sparringReviewCleanMove(entry.san)
              : t.sparringReviewOppMove(entry.san)}
          </p>
        )}

        <div className="otb-dock-foot">
          <span className="otb-feedback-line">
            {d && hasRefutation
              ? t.sparringStage2DualArrowFoot
              : isEn
              ? `Inspecting ply ${revPly} of ${totalPlies} (read-only)`
              : `正在只读回看第 ${revPly}/${totalPlies} 步（不影响当前对局）`}
          </span>
          <div className="otb-dock-actions">
            {d && hasRefutation && (
              <button
                type="button"
                id="btn-sparring-demo-refutation"
                className={`otb-btn ${demoActive ? 'active' : ''}`}
                onClick={onDemoRefutation}
              >
                {demoActive ? t.sparringStopDemoBtn : t.sparringDemoRefutationBtn}
              </button>
            )}
            {d && (
              <button
                type="button"
                id="btn-sparring-ask-master"
                className={`otb-btn ${deepExplain ? 'active' : ''}`}
                disabled={deepLoading}
                onClick={handleAskMaster}
              >
                {deepLoading ? t.sparringAskMasterLoading : t.sparringAskMasterBtn}
              </button>
            )}
            {d && entry && (
              <button
                type="button"
                id="btn-sparring-save-mistake"
                className="otb-btn subtle"
                disabled={Boolean(entry.savedToVault)}
                onClick={() =>
                  onSaveToMistakeVault({
                    stage: 2,
                    decision: d,
                    fenBefore: entry.fenBefore,
                    fenAfter: entry.fenAfter,
                    ply: entry.ply,
                    savedToVault: Boolean(entry.savedToVault),
                    verifiedDeep: entry.verifiedDeep,
                  })
                }
              >
                {entry.savedToVault ? t.sparringSavedMistakeBtn : t.sparringSaveMistakeBtn}
              </button>
            )}
            {canRetryFromHere && (
              <button
                type="button"
                id="btn-review-retry-here"
                className="otb-btn subtle"
                onClick={onRetryFromReview}
              >
                {t.sparringRetryFromReviewBtn}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 4. Live Guided Sparring Active Prompt (only in 'active' or 'blunder_only' tier)
  if (sparring?.prompt) {
    const prompt = sparring.prompt;
    const d = prompt.decision;
    const isStage2 = prompt.stage >= 2;
    const demoActive = Boolean(sparring.demoActive);
    const hasRefutation = Boolean(d.refutationPvUci && d.refutationPvUci.length > 0);
    const motifLabels = isEn ? d.motifLabelsEn || [] : d.motifLabelsZh || [];
    const severityText =
      d.severity === 'blunder'
        ? t.sparringSevBlunder
        : d.severity === 'mistake'
        ? t.sparringSevMistake
        : t.sparringSevInaccuracy;

    return (
      <div
        className={`otb-dock sparring-dock sparring-gm-dock severity-${d.severity}`}
        role="region"
        aria-label={t.sparringCoachTitle}
      >
        <div className="otb-dock-head">
          <div className="sparring-title-group">
            <div className="sparring-title-row">
              <span className="otb-dock-title">
                {t.sparringCoachTitle} · {severityText}
              </span>
              {prompt.verifiedDeep && (
                <span className="sparring-verified-tag">{t.sparringVerifiedDeepTag}</span>
              )}
            </div>
            <span className="sparring-meta-line">
              {isStage2
                ? `${t.sparringPlayedLabel} ${d.playedSan} · ${t.sparringBestLabel} ${d.bestSan} · -${d.winLossPct.toFixed(1)}%`
                : `${t.sparringPlayedLabel} ${d.playedSan} · -${d.winLossPct.toFixed(1)}%`}
            </span>
          </div>
          <span className="sparring-stage-meta">
            {isStage2 ? t.sparringStage2Label : t.sparringStage1Label}
          </span>
        </div>

        {motifLabels.length > 0 && (
          <div className="sparring-motif-row" aria-label="Tactical motifs">
            {motifLabels.slice(0, 3).map((label) => (
              <span key={label} className="sparring-motif-tag">
                {label}
              </span>
            ))}
          </div>
        )}

        {demoActive && sparring.demoStepLabel && (
          <div className="sparring-demo-banner" role="status" aria-live="polite">
            {sparring.demoStepLabel}
          </div>
        )}

        {!isStage2 ? (
          !demoActive && (
            <p className="otb-dock-prompt">
              {isEn ? d.stage1HintEn : d.stage1HintZh}
            </p>
          )
        ) : (
          renderGrandmasterBreakdown(d, demoActive, true)
        )}

        <div className="otb-dock-foot">
          <span className="otb-feedback-line">
            {isStage2
              ? hasRefutation
                ? t.sparringStage2DualArrowFoot
                : t.sparringStage2Foot
              : t.sparringStage1Foot(d.bestFromSq)}
          </span>
          <div className="otb-dock-actions">
            <button
              type="button"
              id="btn-sparring-retry"
              className="otb-btn primary"
              onClick={onRetryMove}
            >
              {t.sparringRetryBtn}
            </button>
            {!isStage2 ? (
              <button
                type="button"
                id="btn-sparring-reveal"
                className="otb-btn"
                onClick={onRevealBest}
              >
                {t.sparringShowArrowBtn}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  id="btn-sparring-accept"
                  className="otb-btn"
                  onClick={onAcceptBest}
                >
                  {t.sparringPlayBestBtn(d.bestSan)}
                </button>
                {hasRefutation && (
                  <button
                    type="button"
                    id="btn-sparring-demo-refutation"
                    className={`otb-btn ${demoActive ? 'active' : ''}`}
                    onClick={onDemoRefutation}
                  >
                    {demoActive ? t.sparringStopDemoBtn : t.sparringDemoRefutationBtn}
                  </button>
                )}
                <button
                  type="button"
                  id="btn-sparring-ask-master"
                  className={`otb-btn ${deepExplain ? 'active' : ''}`}
                  disabled={deepLoading}
                  onClick={handleAskMaster}
                >
                  {deepLoading ? t.sparringAskMasterLoading : t.sparringAskMasterBtn}
                </button>
                <button
                  type="button"
                  id="btn-sparring-save-mistake"
                  className="otb-btn subtle"
                  disabled={prompt.savedToVault}
                  onClick={() => onSaveToMistakeVault(prompt)}
                >
                  {prompt.savedToVault ? t.sparringSavedMistakeBtn : t.sparringSaveMistakeBtn}
                </button>
              </>
            )}
            <button
              type="button"
              id="btn-sparring-keep"
              className="otb-btn subtle"
              onClick={onKeepMove}
            >
              {t.sparringKeepMoveBtn}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 5. Proactive Threat Radar Banner — ONLY auto-shown in 'active' (full-guidance beginner) mode!
  const intervention: SparringInterventionMode = sparring?.intervention || 'quiet';
  const showAutoThreatBanner =
    sparring?.enabled &&
    intervention === 'active' &&
    sparring.threatRadar !== false &&
    sparring.opponentThreat?.hasThreat &&
    !sparring.retrying &&
    !sparring.checking;

  const autoThreatBanner = showAutoThreatBanner && sparring?.opponentThreat ? (
    <div
      className={`sparring-threat-radar urgency-${sparring.opponentThreat.severity}`}
      role="region"
      aria-label={t.sparringThreatRadarTitle}
    >
      <div className="sparring-threat-main">
        <div className="sparring-threat-head">
          <span className="sparring-threat-title">
            {isEn ? sparring.opponentThreat.headlineEn : sparring.opponentThreat.headlineZh}
          </span>
          {(isEn ? sparring.opponentThreat.motifLabelsEn[0] : sparring.opponentThreat.motifLabelsZh[0]) && (
            <span className="sparring-motif-tag is-threat">
              {isEn ? sparring.opponentThreat.motifLabelsEn[0] : sparring.opponentThreat.motifLabelsZh[0]}
            </span>
          )}
        </div>
        <p className="sparring-threat-desc">
          {isEn ? sparring.opponentThreat.detailEn : sparring.opponentThreat.detailZh}
        </p>
      </div>
      <div className="sparring-threat-actions">
        <button
          type="button"
          id="btn-sparring-threat-arrow"
          className={`otb-btn subtle ${sparring.showingThreatArrow ? 'active' : ''}`}
          onClick={onToggleThreatArrow}
        >
          {sparring.showingThreatArrow ? t.sparringHideThreatArrowBtn : t.sparringShowThreatArrowBtn}
        </button>
        <button
          type="button"
          id="btn-sparring-threat-dismiss"
          className="otb-btn subtle"
          onClick={onDismissThreat}
        >
          {t.sparringDismissThreatBtn}
        </button>
      </div>
    </div>
  ) : null;

  // 6. Quiet On-Demand Practice Bar: Prev/Next Stepper + subtle mistake dots + Pull-only "Ask Coach"
  const totalPlies = sparring?.totalPlies ?? 0;
  const timeline = sparring?.timeline || [];
  const recentDots = timeline.slice(-12);
  const hasSilentThreat = Boolean(
    sparring?.enabled &&
      sparring.threatRadar !== false &&
      sparring.opponentThreat?.hasThreat,
  );
  const threatMotifLabel = hasSilentThreat && sparring?.opponentThreat
    ? (isEn ? sparring.opponentThreat.motifLabelsEn[0] : sparring.opponentThreat.motifLabelsZh[0]) ||
      (isEn ? 'Tactic' : '战术威胁')
    : '';

  const showQuietBar =
    !sparring?.checking &&
    (Boolean(sparring?.enabled) || totalPlies > 0);

  const handleTogglePullCoach = () => {
    setPullCoachLevel((cur) => (cur === 0 ? 1 : 0));
  };

  const handleRevealThreatFromPull = () => {
    setPullCoachLevel(2);
    if (!sparring?.showingThreatArrow) {
      onToggleThreatArrow();
    }
  };

  const quietPracticeBar = showQuietBar ? (
    <div className="sparring-quiet-wrap">
      {sparring?.enabled && intervention !== 'active' && pullCoachLevel > 0 && (
        <div
          className={`sparring-pull-popover ${pullCoachLevel === 2 && hasSilentThreat ? 'is-revealed' : ''}`}
          role="region"
          aria-label={t.sparringPullCoachBtn}
        >
          <div className="sparring-pull-head">
            <span className="sparring-pull-title">
              {pullCoachLevel === 2 && hasSilentThreat && sparring.opponentThreat
                ? isEn
                  ? sparring.opponentThreat.headlineEn
                  : sparring.opponentThreat.headlineZh
                : t.sparringPullClueTitle}
            </span>
            <button
              type="button"
              className="sparring-pull-close"
              onClick={() => setPullCoachLevel(0)}
              aria-label={t.sparringDismissThreatBtn}
            >
              ×
            </button>
          </div>

          {hasSilentThreat && sparring.opponentThreat ? (
            pullCoachLevel === 1 ? (
              <>
                <p className="sparring-pull-body">
                  {t.sparringPullThreatNudge(threatMotifLabel)}
                </p>
                <div className="sparring-pull-actions">
                  <button
                    type="button"
                    id="btn-pull-reveal-threat"
                    className="otb-btn"
                    onClick={handleRevealThreatFromPull}
                  >
                    {t.sparringPullRevealThreatBtn}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="sparring-pull-body">
                  {isEn ? sparring.opponentThreat.detailEn : sparring.opponentThreat.detailZh}
                </p>
                <div className="sparring-pull-actions">
                  <button
                    type="button"
                    id="btn-sparring-threat-arrow"
                    className={`otb-btn subtle ${sparring.showingThreatArrow ? 'active' : ''}`}
                    onClick={onToggleThreatArrow}
                  >
                    {sparring.showingThreatArrow ? t.sparringHideThreatArrowBtn : t.sparringShowThreatArrowBtn}
                  </button>
                </div>
              </>
            )
          ) : (
            <>
              <p className="sparring-pull-body">{t.sparringPullCalmBody}</p>
              {sparring.canPullHint && (
                <div className="sparring-pull-actions">
                  <button
                    type="button"
                    id="btn-pull-origin-hint"
                    className={`otb-btn subtle ${sparring.manualHintSq ? 'active' : ''}`}
                    onClick={onRevealLiveHint}
                  >
                    {sparring.manualHintSq
                      ? t.sparringPullOriginHintActive(sparring.manualHintSq)
                      : t.sparringPullOriginHintBtn}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="sparring-quiet-bar" role="toolbar" aria-label="In-game step review and coach">
        <div className="sparring-quiet-stepper">
          <button
            type="button"
            id="btn-quiet-step-back"
            className="sparring-step-btn"
            disabled={totalPlies === 0}
            onClick={onStepBack}
            title={isEn ? 'Review previous move ([)' : '回看上一步（快捷键 [ ）'}
          >
            ← {t.sparringStepBackBtn}
          </button>

          {recentDots.length > 0 && (
            <div className="sparring-dot-strip" aria-label="Recent move markers">
              {recentDots.map((dot) => {
                const isFlagged = dot.severity !== 'none';
                const title = isFlagged
                  ? isEn
                    ? `Ply ${dot.ply}: ${dot.san} (${dot.severity}) — click to review`
                    : `第 ${dot.ply} 步：${dot.san}（${dot.severity === 'blunder' ? '漏着' : dot.severity === 'mistake' ? '失误' : '不精确'}）— 点击回看`
                  : isEn
                  ? `Ply ${dot.ply}: ${dot.san}`
                  : `第 ${dot.ply} 步：${dot.san}`;
                return (
                  <button
                    key={dot.ply}
                    type="button"
                    className={`sparring-ply-dot sev-${dot.severity}`}
                    onClick={() => onStepToPly(dot.ply)}
                    title={title}
                    aria-label={title}
                  />
                );
              })}
            </div>
          )}

          <span className="sparring-ply-count">
            {isEn ? `${totalPlies} ply` : `第 ${totalPlies} 步`}
          </span>
        </div>

        {sparring?.enabled && intervention !== 'active' && (
          <button
            type="button"
            id="btn-quiet-ask-coach"
            className={`sparring-pull-btn ${pullCoachLevel > 0 ? 'active' : ''} ${hasSilentThreat ? 'has-clue' : ''}`}
            onClick={handleTogglePullCoach}
            aria-expanded={pullCoachLevel > 0}
          >
            {hasSilentThreat && <span className="sparring-clue-dot" aria-hidden="true" />}
            {t.sparringPullCoachBtn}
          </button>
        )}
      </div>
    </div>
  ) : null;

  // 7. Compact helper when retrying or briefly checking
  if (sparring?.enabled && (sparring.retrying || sparring.checking)) {
    return (
      <>
        {praiseToast}
        <div className="sparring-mini-banner" role="status" aria-live="polite">
          {sparring.checking ? t.sparringCheckingLine : t.sparringRetryingLine}
        </div>
      </>
    );
  }

  return (
    <>
      {praiseToast}
      {autoThreatBanner}
      {quietPracticeBar}
    </>
  );
};
