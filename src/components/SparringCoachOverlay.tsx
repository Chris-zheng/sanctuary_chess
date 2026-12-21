import React, { useEffect, useState } from 'react';
import type { SparringDecision, SparringStrictness } from '../../shared/sparringCoach';
import { getOpeningCourseById } from '../../shared/openingCourses';
import { type Locale, UI_TEXT } from '../i18n/locale';

export interface SparringPromptState {
  stage: 1 | 2;
  decision: SparringDecision;
  fenBefore: string;
  fenAfter: string;
  ply: number;
  savedToVault: boolean;
}

export interface SparringUiState {
  enabled: boolean;
  strictness: SparringStrictness;
  checking: boolean;
  prompt: SparringPromptState | null;
  retrying: boolean;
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
  sparring: SparringUiState | undefined;
  openingCourse: OpeningCourseUiState | undefined;
  onRetryMove: () => void;
  onRevealBest: () => void;
  onAcceptBest: () => void;
  onKeepMove: () => void;
  onSaveToMistakeVault: (prompt: SparringPromptState) => void;
  onRevealOpeningHint: () => void;
  onToggleOpeningBlind: () => void;
  onReplayOpeningCourse: (courseId: string, blindMode: boolean) => void;
  onContinueOpeningIntoSparring: () => void;
  onStopOpeningCourse: () => void;
}

export const SparringCoachOverlay: React.FC<SparringCoachOverlayProps> = ({
  locale,
  sparring,
  openingCourse,
  onRetryMove,
  onRevealBest,
  onAcceptBest,
  onKeepMove,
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

  useEffect(() => {
    const seq = sparring?.praise?.seq ?? 0;
    if (!seq) return;
    setVisiblePraiseSeq(seq);
    const timer = window.setTimeout(() => {
      setVisiblePraiseSeq((cur) => (cur === seq ? 0 : cur));
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [sparring?.praise?.seq]);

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
    !sparring.prompt ? (
      <div className="sparring-praise-toast" role="status" aria-live="polite">
        {isEn ? sparring.praise.textEn : sparring.praise.textZh}
      </div>
    ) : null;

  // 3. Live Guided Sparring Active Prompt (Stage 1 Socratic Nudge -> Stage 2 Concrete Reveal)
  if (sparring?.prompt) {
    const prompt = sparring.prompt;
    const d = prompt.decision;
    const isStage2 = prompt.stage >= 2;
    const severityText =
      d.severity === 'blunder'
        ? t.sparringSevBlunder
        : d.severity === 'mistake'
        ? t.sparringSevMistake
        : t.sparringSevInaccuracy;

    return (
      <div
        className={`otb-dock sparring-dock severity-${d.severity}`}
        role="region"
        aria-label={t.sparringCoachTitle}
      >
        <div className="otb-dock-head">
          <div className="sparring-title-group">
            <span className="otb-dock-title">
              {t.sparringCoachTitle} · {severityText}
            </span>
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

        <p className="otb-dock-prompt">
          {isStage2
            ? isEn
              ? d.stage2ExplanationEn
              : d.stage2ExplanationZh
            : isEn
            ? d.stage1HintEn
            : d.stage1HintZh}
        </p>

        <div className="otb-dock-foot">
          <span className="otb-feedback-line">
            {isStage2 ? t.sparringStage2Foot : t.sparringStage1Foot(d.bestFromSq)}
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

  // 4. Compact helper when retrying or briefly checking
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

  return praiseToast;
};
