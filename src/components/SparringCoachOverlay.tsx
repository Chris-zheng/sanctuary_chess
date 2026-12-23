import React, { useEffect, useRef, useState } from 'react';
import {
  SPARRING_THINK_GRACE_MS,
  resolveSparringHintVisibility,
  type SparringDecision,
  type SparringInterventionMode,
  type SparringSeverity,
  type SparringStrictness,
  type SparringThreatTiming,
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
  threatTiming?: SparringThreatTiming;
  showLiveDots?: boolean;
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
  onSelectIntervention?: (mode: SparringInterventionMode) => void;
  onSelectThreatTiming?: (timing: SparringThreatTiming) => void;
  onToggleShowLiveDots?: (enabled: boolean) => void;
  onSelectStrictness?: (level: SparringStrictness) => void;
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
  onSelectIntervention,
  onSelectThreatTiming,
  onToggleShowLiveDots,
  onSelectStrictness,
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
  // On-demand Pull Coach level: 0 = closed, 1 = non-spoiler clue, 2 = full threat reveal
  const [pullCoachLevel, setPullCoachLevel] = useState<0 | 1 | 2>(0);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [thinkElapsedMs, setThinkElapsedMs] = useState<number>(0);
  const deepAbortRef = useRef<AbortController | null>(null);
  const quietWrapRef = useRef<HTMLDivElement | null>(null);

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
    setSettingsOpen(false);
  }, [sparring?.totalPlies, sparring?.reviewPly, sparring?.prompt]);

  // Close in-bar settings popover on outside click or Escape
  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (quietWrapRef.current && !quietWrapRef.current.contains(ev.target as Node)) {
        setSettingsOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setSettingsOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [settingsOpen]);

  // Calm independent thinking grace timer for 'after_think' threat timing (resets on every ply)
  const resolvedThreatTiming: SparringThreatTiming =
    sparring?.threatTiming ||
    (sparring?.threatRadar === false ? 'off' : 'on_demand');
  const threatSignalKey = sparring?.opponentThreat?.hasThreat
    ? `${sparring.totalPlies ?? 0}|${sparring.opponentThreat.oppMoveUci || ''}`
    : '';

  useEffect(() => {
    setThinkElapsedMs(0);
    if (
      !sparring?.enabled ||
      resolvedThreatTiming !== 'after_think' ||
      !threatSignalKey ||
      sparring.retrying ||
      sparring.checking ||
      sparring.reviewPly != null ||
      Boolean(sparring.prompt)
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      setThinkElapsedMs(SPARRING_THINK_GRACE_MS);
    }, SPARRING_THINK_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [
    sparring?.enabled,
    resolvedThreatTiming,
    threatSignalKey,
    sparring?.retrying,
    sparring?.checking,
    sparring?.reviewPly,
    sparring?.prompt,
  ]);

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

  // 5. Threat Radar Banner & Hint Visibility — strictly governed by user's Threat Hint Timing
  const intervention: SparringInterventionMode = sparring?.intervention || 'quiet';
  const showLiveDots = sparring?.showLiveDots !== false;
  const inReview = sparring?.reviewPly !== null && sparring?.reviewPly !== undefined;
  const hasRawThreat = Boolean(sparring?.opponentThreat?.hasThreat);

  const hintVisibility = resolveSparringHintVisibility({
    enabled: Boolean(sparring?.enabled),
    threatTiming: resolvedThreatTiming,
    showLiveDots,
    hasThreat: hasRawThreat,
    thinkElapsedMs,
    retrying: Boolean(sparring?.retrying),
    checking: Boolean(sparring?.checking),
    inReview,
  });

  const autoThreatBanner =
    hintVisibility.showAutoThreatBanner && sparring?.opponentThreat ? (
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
            {hintVisibility.isAfterThinkReady && (
              <span className="sparring-motif-tag is-grace">{t.sparringAfterThinkTag}</span>
            )}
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

  // 6. Quiet On-Demand Practice Bar: Prev/Next Stepper + Move Dots + Quick Timing Popover + Pull-Only "Ask Coach"
  const totalPlies = sparring?.totalPlies ?? 0;
  const timeline = sparring?.timeline || [];
  const recentDots = timeline.slice(-12);
  const canRevealThreat = hintVisibility.canRevealThreatOnPull;
  const threatMotifLabel =
    canRevealThreat && sparring?.opponentThreat
      ? (isEn ? sparring.opponentThreat.motifLabelsEn[0] : sparring.opponentThreat.motifLabelsZh[0]) ||
        (isEn ? 'Tactic' : '战术威胁')
      : '';

  const showQuietBar =
    !sparring?.checking &&
    (Boolean(sparring?.enabled) || totalPlies > 0);

  const handleTogglePullCoach = () => {
    setSettingsOpen(false);
    setPullCoachLevel((cur) => (cur === 0 ? 1 : 0));
  };

  const handleToggleQuickSettings = () => {
    setPullCoachLevel(0);
    setSettingsOpen((cur) => !cur);
  };

  const handleRevealThreatFromPull = () => {
    setPullCoachLevel(2);
    if (!sparring?.showingThreatArrow) {
      onToggleThreatArrow();
    }
  };

  const interventionShortLabel =
    intervention === 'quiet'
      ? isEn
        ? 'Quiet'
        : '安静'
      : intervention === 'blunder_only'
      ? isEn
        ? 'Blunders'
        : '仅大漏'
      : isEn
      ? 'Proactive'
      : '引导';

  const timingShortLabel =
    resolvedThreatTiming === 'off'
      ? isEn
        ? 'No Radar'
        : '关雷达'
      : resolvedThreatTiming === 'on_demand'
      ? isEn
        ? 'Pull'
        : '按需'
      : resolvedThreatTiming === 'after_think'
      ? '6s'
      : isEn
      ? 'Instant'
      : '即时';

  const interventionDesc =
    intervention === 'quiet'
      ? t.sparringInterventionHintQuiet
      : intervention === 'blunder_only'
      ? t.sparringInterventionHintBlunder
      : t.sparringInterventionHintActive;

  const threatTimingDesc =
    resolvedThreatTiming === 'off'
      ? t.sparringThreatTimingHintOff
      : resolvedThreatTiming === 'on_demand'
      ? t.sparringThreatTimingHintOnDemand
      : resolvedThreatTiming === 'after_think'
      ? t.sparringThreatTimingHintAfterThink
      : t.sparringThreatTimingHintImmediate;

  const canAdjustTimingInline = Boolean(
    sparring?.enabled && (onSelectIntervention || onSelectThreatTiming || onToggleShowLiveDots),
  );

  const quietPracticeBar = showQuietBar ? (
    <div className="sparring-quiet-wrap" ref={quietWrapRef}>
      {sparring?.enabled && settingsOpen && canAdjustTimingInline && (
        <div
          id="sparring-settings-popover"
          className="sparring-settings-popover"
          role="dialog"
          aria-label={t.sparringQuickControlsTitle}
        >
          <div className="sparring-pull-head">
            <span className="sparring-pull-title">{t.sparringQuickControlsTitle}</span>
            <button
              type="button"
              className="sparring-pull-close"
              onClick={() => setSettingsOpen(false)}
              aria-label={t.close}
            >
              ×
            </button>
          </div>

          {onSelectIntervention && (
            <div className="sparring-quick-group">
              <span className="sparring-quick-label">{t.sparringInterventionLabel}</span>
              <div className="sanctum-seg-group" role="group" aria-label={t.sparringInterventionLabel}>
                {(['quiet', 'blunder_only', 'active'] as SparringInterventionMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    id={`btn-quick-intv-${mode}`}
                    className={`sanctum-seg-btn ${intervention === mode ? 'active' : ''}`}
                    onClick={() => onSelectIntervention(mode)}
                  >
                    {mode === 'quiet'
                      ? t.sparringInterventionQuiet
                      : mode === 'blunder_only'
                      ? t.sparringInterventionBlunder
                      : t.sparringInterventionActive}
                  </button>
                ))}
              </div>
              <p className="sparring-quick-hint">{interventionDesc}</p>
            </div>
          )}

          {onSelectThreatTiming && (
            <div className="sparring-quick-group">
              <span className="sparring-quick-label">{t.sparringThreatTimingLabel}</span>
              <div
                className="sanctum-seg-group sanctum-seg-4"
                role="group"
                aria-label={t.sparringThreatTimingLabel}
              >
                {(['off', 'on_demand', 'after_think', 'immediate'] as SparringThreatTiming[]).map((timing) => (
                  <button
                    key={timing}
                    type="button"
                    id={`btn-quick-threat-${timing}`}
                    className={`sanctum-seg-btn ${resolvedThreatTiming === timing ? 'active' : ''}`}
                    onClick={() => onSelectThreatTiming(timing)}
                  >
                    {timing === 'off'
                      ? t.sparringThreatTimingOff
                      : timing === 'on_demand'
                      ? t.sparringThreatTimingOnDemand
                      : timing === 'after_think'
                      ? t.sparringThreatTimingAfterThink
                      : t.sparringThreatTimingImmediate}
                  </button>
                ))}
              </div>
              <p className="sparring-quick-hint">{threatTimingDesc}</p>
            </div>
          )}

          <div className="sparring-quick-footer">
            {onToggleShowLiveDots && (
              <div className="sparring-quick-toggle-inline">
                <span className="sparring-quick-label">{t.sparringLiveDotsLabel}</span>
                <button
                  type="button"
                  id="btn-quick-live-dots"
                  className={`sanctum-switch ${showLiveDots ? 'on' : ''}`}
                  onClick={() => onToggleShowLiveDots(!showLiveDots)}
                  aria-pressed={showLiveDots}
                >
                  {showLiveDots ? t.stateOn : t.stateOff}
                </button>
              </div>
            )}

            {onSelectStrictness && (
              <div className="sparring-quick-strict-inline">
                {(['gentle', 'strict'] as SparringStrictness[]).map((level) => (
                  <button
                    key={level}
                    type="button"
                    id={`btn-quick-strict-${level}`}
                    className={`sparring-mini-chip ${
                      (sparring.strictness || 'gentle') === level ? 'active' : ''
                    }`}
                    onClick={() => onSelectStrictness(level)}
                  >
                    {level === 'gentle' ? t.sparringGentle : t.sparringStrict}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {sparring?.enabled && pullCoachLevel > 0 && (
        <div
          className={`sparring-pull-popover ${pullCoachLevel === 2 && canRevealThreat ? 'is-revealed' : ''}`}
          role="region"
          aria-label={t.sparringPullCoachBtn}
        >
          <div className="sparring-pull-head">
            <span className="sparring-pull-title">
              {pullCoachLevel === 2 && canRevealThreat && sparring.opponentThreat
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

          {canRevealThreat && sparring.opponentThreat ? (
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
              <p className="sparring-pull-body">
                {resolvedThreatTiming === 'off' ? t.sparringThreatOffPullNote : t.sparringPullCalmBody}
              </p>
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
                const revealSeverity = hintVisibility.showLiveDotSeverity && dot.severity !== 'none';
                const dotClass = revealSeverity ? `sev-${dot.severity}` : 'sev-none';
                const title = revealSeverity
                  ? isEn
                    ? `Ply ${dot.ply}: ${dot.san} (${dot.severity}) — click to review`
                    : `第 ${dot.ply} 步：${dot.san}（${dot.severity === 'blunder' ? '漏着' : dot.severity === 'mistake' ? '失误' : '不精确'}）— 点击回看`
                  : isEn
                  ? `Ply ${dot.ply}: ${dot.san} — click to review`
                  : `第 ${dot.ply} 步：${dot.san} — 点击回看`;
                return (
                  <button
                    key={dot.ply}
                    type="button"
                    className={`sparring-ply-dot ${dotClass}`}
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

        {sparring?.enabled && (
          <div className="sparring-quiet-actions">
            {canAdjustTimingInline && (
              <button
                type="button"
                id="btn-quiet-coach-settings"
                className={`sparring-mode-chip ${settingsOpen ? 'active' : ''}`}
                onClick={handleToggleQuickSettings}
                aria-expanded={settingsOpen}
                aria-label={t.sparringQuickControlsBtnAria}
                title={t.sparringQuickControlsTitle}
              >
                <span className="sparring-mode-chip-text">
                  {interventionShortLabel} · {timingShortLabel}
                </span>
                <span className="sparring-mode-caret" aria-hidden="true">
                  {settingsOpen ? '▾' : '▴'}
                </span>
              </button>
            )}

            <button
              type="button"
              id="btn-quiet-ask-coach"
              className={`sparring-pull-btn ${pullCoachLevel > 0 ? 'active' : ''}`}
              onClick={handleTogglePullCoach}
              aria-expanded={pullCoachLevel > 0}
            >
              {t.sparringPullCoachBtn}
            </button>
          </div>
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
