import React, { useEffect } from 'react';
import type { DailyTrainingPack } from '../../shared/dailyTraining';
import { TROPHY_BADGES } from '../data/matchRecords';
import { type Locale, UI_TEXT } from '../i18n/locale';

export interface TrainingHubProps {
  locale: Locale;
  dailyPack: DailyTrainingPack;
  dailyCompletedCount: number;
  dailyStreakDays: number;
  dueMistakeCount: number;
  totalMistakeCount: number;
  matchCount: number;
  unlockedBadgeCount: number;
  onOpenDailyTraining: () => void;
  onOpenOpeningTrainer: () => void;
  onOpenMistakes: () => void;
  onStartVisionDrill: () => void;
  onOpenMasterTheater: () => void;
  onOpenHistory: () => void;
  onOpenChessComCoach: () => void;
  onEnterTrophyWall: () => void;
  onBeforeNavigateLink?: () => void;
}

interface TrainingHubContentProps extends TrainingHubProps {
  variant: 'home' | 'modal';
}

export const TrainingHubContent: React.FC<TrainingHubContentProps> = ({
  variant,
  locale,
  dailyPack,
  dailyCompletedCount,
  dailyStreakDays,
  dueMistakeCount,
  totalMistakeCount,
  matchCount,
  unlockedBadgeCount,
  onOpenDailyTraining,
  onOpenOpeningTrainer,
  onOpenMistakes,
  onStartVisionDrill,
  onOpenMasterTheater,
  onOpenHistory,
  onOpenChessComCoach,
  onEnterTrophyWall,
  onBeforeNavigateLink,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];
  const prefix = variant === 'home' ? 'btn-home' : 'btn-hub';
  const dailyTotal = dailyPack.tasks.length;
  const dailyDone = dailyTotal > 0 && dailyCompletedCount >= dailyTotal;

  const dailyCtaLabel = dailyDone
    ? isEn
      ? 'Review & Tactics'
      : '复盘与专题'
    : dailyCompletedCount > 0
      ? isEn
        ? 'Continue Pack'
        : '继续训练'
      : isEn
        ? 'Start Daily Pack'
        : '开始今日训练';

  const mistakeMeta =
    dueMistakeCount > 0
      ? isEn
        ? `${dueMistakeCount} due`
        : `${dueMistakeCount} 题待复练`
      : totalMistakeCount > 0
        ? isEn
          ? `${totalMistakeCount} cards`
          : `共 ${totalMistakeCount} 题`
        : isEn
          ? 'Auto-collected'
          : '自动收录错题';

  return (
    <div className={`training-hub-content is-${variant}`}>
      {/* Section 1: Train Modes */}
      <section className="hub-section" aria-label={t.hubSectionTrain}>
        <div className="hub-section-head">
          <h3 className="hub-section-title">{t.hubSectionTrain}</h3>
        </div>

        {/* Featured Card: Daily Puzzles & Tactical Drills */}
        <button
          type="button"
          id={`${prefix}-daily`}
          className={`hub-featured-card ${dailyDone ? 'is-complete' : ''}`}
          onClick={onOpenDailyTraining}
        >
          <div className="hub-featured-main">
            <div className="hub-featured-top">
              <span className="hub-card-glyph" aria-hidden="true">✦</span>
              <span className="hub-featured-title">{t.hubDailyTitle}</span>
            </div>
            <div className="hub-featured-meta">
              <span className={dailyDone ? 'is-accent-green' : 'is-accent-gold'}>
                {dailyDone
                  ? isEn
                    ? `✓ ${dailyCompletedCount}/${dailyTotal} complete`
                    : `✓ 今日已完成 ${dailyCompletedCount}/${dailyTotal}`
                  : isEn
                    ? `${dailyCompletedCount}/${dailyTotal} today`
                    : `今日进度 ${dailyCompletedCount}/${dailyTotal}`}
              </span>
              <span className="hub-meta-sep" aria-hidden="true">·</span>
              <span>ELO {dailyPack.effectiveElo}</span>
              {dailyStreakDays > 0 && (
                <>
                  <span className="hub-meta-sep" aria-hidden="true">·</span>
                  <span>{isEn ? `${dailyStreakDays}d streak` : `连续 ${dailyStreakDays} 天`}</span>
                </>
              )}
            </div>
            <p className="hub-featured-desc">
              {isEn ? dailyPack.rationaleEn : dailyPack.rationaleZh}
            </p>
          </div>
          <span className="hub-featured-cta">
            <span>{dailyCtaLabel}</span>
            <span className="hub-arrow" aria-hidden="true">→</span>
          </span>
        </button>

        {/* Core Training Modes (2x2 Grid) */}
        <div className="hub-train-grid">
          <button
            type="button"
            id={`${prefix}-openings`}
            className="hub-mode-card"
            onClick={onOpenOpeningTrainer}
          >
            <div className="hub-mode-head">
              <span className="hub-mode-title">{t.homeOpeningsBtn}</span>
              <span className="hub-mode-stat">{isEn ? '14 courses' : '14 套课程'}</span>
            </div>
            <p className="hub-mode-desc">{t.hubOpeningsDesc}</p>
          </button>

          <button
            type="button"
            id={`${prefix}-mistakes`}
            className={`hub-mode-card ${dueMistakeCount > 0 ? 'has-attention' : ''}`}
            onClick={onOpenMistakes}
          >
            <div className="hub-mode-head">
              <span className="hub-mode-title">{t.homeMistakesBtn}</span>
              <span className={`hub-mode-stat ${dueMistakeCount > 0 ? 'is-accent-gold' : ''}`}>
                {mistakeMeta}
              </span>
            </div>
            <p className="hub-mode-desc">{t.hubMistakesDesc}</p>
          </button>

          <button
            type="button"
            id={`${prefix}-vision`}
            className="hub-mode-card"
            onClick={onStartVisionDrill}
          >
            <div className="hub-mode-head">
              <span className="hub-mode-title">{t.hubVisionTitle}</span>
              <span className="hub-mode-stat">{isEn ? '3D Live' : '3D 实景'}</span>
            </div>
            <p className="hub-mode-desc">{t.hubVisionDesc}</p>
          </button>

          <button
            type="button"
            id={`${prefix}-masters`}
            className="hub-mode-card"
            onClick={onOpenMasterTheater}
          >
            <div className="hub-mode-head">
              <span className="hub-mode-title">{t.homeMastersBtn}</span>
              <span className="hub-mode-stat">{isEn ? 'Live & Classics' : '直播与名局'}</span>
            </div>
            <p className="hub-mode-desc">{t.hubMastersDesc}</p>
          </button>
        </div>
      </section>

      {/* Section 2: Review Tools */}
      <section className="hub-section hub-section-review" aria-label={t.hubSectionReview}>
        <div className="hub-section-head">
          <h3 className="hub-section-title">{t.hubSectionReview}</h3>
        </div>

        <div className="hub-review-grid">
          <button
            type="button"
            id={`${prefix}-history`}
            className="hub-review-card"
            onClick={onOpenHistory}
          >
            <div className="hub-review-head">
              <span className="hub-review-title">{t.historyBtn}</span>
              <span className="hub-review-stat">{matchCount}</span>
            </div>
            <span className="hub-review-desc">{t.hubHistoryDesc}</span>
          </button>

          <button
            type="button"
            id={`${prefix}-chesscom`}
            className="hub-review-card"
            onClick={onOpenChessComCoach}
          >
            <div className="hub-review-head">
              <span className="hub-review-title">{t.hubExternalCoachTitle}</span>
              <span className="hub-review-stat">Sync</span>
            </div>
            <span className="hub-review-desc">{t.hubExternalCoachDesc}</span>
          </button>

          <a
            href="/report"
            id={`${prefix}-report`}
            className="hub-review-card hub-review-link"
            onClick={() => onBeforeNavigateLink?.()}
          >
            <div className="hub-review-head">
              <span className="hub-review-title">{t.weeklyReportShort}</span>
              <span className="hub-review-stat">PGN</span>
            </div>
            <span className="hub-review-desc">{t.hubWeeklyReportDesc}</span>
          </a>

          <button
            type="button"
            id={`${prefix}-trophy`}
            className="hub-review-card"
            onClick={onEnterTrophyWall}
          >
            <div className="hub-review-head">
              <span className="hub-review-title">{t.trophyBtn}</span>
              <span className="hub-review-stat">
                {unlockedBadgeCount}/{TROPHY_BADGES.length}
              </span>
            </div>
            <span className="hub-review-desc">{t.hubTrophyDesc}</span>
          </button>
        </div>
      </section>
    </div>
  );
};

interface TrainingHubModalProps extends TrainingHubProps {
  open: boolean;
  onClose: () => void;
}

export const TrainingHubModal: React.FC<TrainingHubModalProps> = ({
  open,
  onClose,
  ...hubProps
}) => {
  const t = UI_TEXT[hubProps.locale];

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop open training-hub-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        id="training-hub-modal"
        className="training-hub-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="training-hub-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="training-hub-modal-head">
          <div className="training-hub-modal-title-group">
            <h2 id="training-hub-title" className="training-hub-modal-title">
              {t.hubTitle}
            </h2>
            <p className="training-hub-modal-sub">{t.hubSubtitle}</p>
          </div>
          <button
            type="button"
            id="btn-training-hub-close"
            className="training-hub-close-btn"
            onClick={onClose}
            aria-label={t.close}
          >
            ✕
          </button>
        </header>

        <div className="training-hub-modal-body">
          <TrainingHubContent
            variant="modal"
            {...hubProps}
            onBeforeNavigateLink={onClose}
          />
        </div>
      </div>
    </div>
  );
};
