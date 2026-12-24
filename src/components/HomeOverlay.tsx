import React, { useEffect, useRef, useState } from 'react';
import {
  TRAINING_GOALS,
  TRAINING_MODES,
  type TrainingGoalId,
  type TrainingModeId,
  normalizeElo,
} from '../ai/trainingData';
import { PIECE_THEMES } from '../themes/pieceThemes';
import { PIECE_SETS, type PieceSetId } from '../themes/pieceSets';
import { type StreakStats, TIME_CONTROLS } from '../data/matchRecords';
import type { CloudAccountState } from '../data/cloudAccount';
import type { EngineConfigState } from './SanctumDrawer';
import { EloControl } from './EloControl';
import { TrainingHubContent } from './TrainingHubModal';
import {
  type Locale,
  THEME_EN,
  TIME_CONTROL_EN,
  TRAINING_GOAL_EN,
  TRAINING_MODE_EN,
  UI_TEXT,
} from '../i18n/locale';
import type { DailyTrainingPack } from '../../shared/dailyTraining';

interface HomeOverlayProps {
  config: EngineConfigState;
  locale: Locale;
  onChangeLocale: (locale: Locale) => void;
  account: CloudAccountState;
  onOpenAccount: () => void;
  matchCount: number;
  dueMistakeCount: number;
  totalMistakeCount: number;
  streakStats: StreakStats;
  onStartMatch: (opts: {
    side: 'w' | 'b';
    elo: number;
    mode: TrainingModeId;
    trainingGoal: TrainingGoalId;
    timeControlId: string;
    pieceSetId: PieceSetId;
    themeId: string;
    sparringMode?: boolean;
  }) => void;
  onPreviewPieceSet: (pieceSetId: PieceSetId) => void;
  onPreviewTheme: (themeId: string) => void;
  onOpenHistory: () => void;
  onOpenMistakes: () => void;
  onOpenChessComCoach: () => void;
  onOpenOpeningTrainer: () => void;
  onOpenMasterTheater: () => void;
  onStartVisionDrill: () => void;
  onEnterTrophyWall: () => void;
  dailyPack: DailyTrainingPack;
  dailyCompletedCount: number;
  dailyStreakDays: number;
  onOpenDailyTraining: () => void;
}

export const HomeOverlay: React.FC<HomeOverlayProps> = ({
  config,
  locale,
  onChangeLocale,
  account,
  onOpenAccount,
  matchCount,
  dueMistakeCount,
  totalMistakeCount,
  streakStats,
  onStartMatch,
  onPreviewPieceSet,
  onPreviewTheme,
  onOpenHistory,
  onOpenMistakes,
  onOpenChessComCoach,
  onOpenOpeningTrainer,
  onOpenMasterTheater,
  onStartVisionDrill,
  onEnterTrophyWall,
  dailyPack,
  dailyCompletedCount,
  dailyStreakDays,
  onOpenDailyTraining,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];
  const [activeTab, setActiveTab] = useState<'play' | 'train'>('play');
  const [side, setSide] = useState<'w' | 'b'>(config.playerColor === 'b' ? 'b' : 'w');
  const [sparringEnabled, setSparringEnabled] = useState<boolean>(Boolean(config.sparring?.enabled));
  const [elo, setElo] = useState<number>(() => normalizeElo(config.aiElo));
  const latestEloRef = useRef<number>(normalizeElo(config.aiElo));
  const [mode, setMode] = useState<TrainingModeId>(config.aiTrainingMode);
  const [trainingGoal, setTrainingGoal] = useState<TrainingGoalId>(
    config.aiTrainingGoal || 'adaptive_mix'
  );
  const [timeControlId, setTimeControlId] = useState<string>(config.timeControlId || '15+10');
  const [pieceSetId, setPieceSetId] = useState<PieceSetId>(
    config.activePieceSetId || 'classic_staunton'
  );
  const [themeId, setThemeId] = useState<string>(config.activeThemeId || 'classic_marble');

  useEffect(() => {
    const synced = normalizeElo(config.aiElo);
    latestEloRef.current = synced;
    setElo(synced);
  }, [config.aiElo]);

  const handleEloChange = (nextElo: number) => {
    const snapped = normalizeElo(nextElo);
    latestEloRef.current = snapped;
    setElo(snapped);
  };

  const unlockedCount = config.unlockedBadgeIds?.length || 0;
  const dailyTotal = dailyPack.tasks.length;
  const dailyDone = dailyTotal > 0 && dailyCompletedCount >= dailyTotal;

  const trainTabSummary =
    dueMistakeCount > 0
      ? isEn
        ? `${dailyCompletedCount}/${dailyTotal} · ${dueMistakeCount} due`
        : `${dailyCompletedCount}/${dailyTotal} · ${dueMistakeCount} 错题`
      : dailyDone
        ? `✓ ${dailyCompletedCount}/${dailyTotal}`
        : `${dailyCompletedCount}/${dailyTotal}`;

  return (
    <div className="home-overlay" role="dialog" aria-label={t.homeTitle}>
      <div className="home-scrim" aria-hidden="true" />
      <div className="home-shell home-shell-balanced">
        <header className="home-hero">
          <div className="home-hero-top">
            <div className="home-eyebrow">{t.homeEyebrow}</div>
            <div className="home-hero-controls">
              <button
                type="button"
                className={`home-account-btn ${account.authenticated ? 'signed-in' : ''}`}
                onClick={onOpenAccount}
              >
                <span className="home-account-dot" aria-hidden="true" />
                <span>
                  {account.authenticated && account.user
                    ? account.user.username
                    : t.authBtnLogin}
                </span>
              </button>
              <div className="lang-toggle-group" role="group" aria-label="Language">
                <button
                  type="button"
                  className={`lang-toggle-btn ${locale === 'zh' ? 'active' : ''}`}
                  onClick={() => onChangeLocale('zh')}
                >
                  中文
                </button>
                <button
                  type="button"
                  className={`lang-toggle-btn ${locale === 'en' ? 'active' : ''}`}
                  onClick={() => onChangeLocale('en')}
                >
                  EN
                </button>
              </div>
            </div>
          </div>

          <div className="home-title-row">
            <h1 className="home-title">{t.homeTitle}</h1>
            {(streakStats.currentCount > 0 || streakStats.bestWinStreak > 0) && (
              <div className="home-streak-inline">
                {streakStats.currentType === 'win' && streakStats.currentCount > 0 && (
                  <span className="home-streak-text is-win">
                    {t.winStreakBadge(streakStats.currentCount)}
                  </span>
                )}
                {streakStats.currentType === 'loss' && streakStats.currentCount > 0 && (
                  <span className="home-streak-text is-loss">
                    {t.lossStreakBadge(streakStats.currentCount)}
                  </span>
                )}
                {streakStats.bestWinStreak > 0 && (
                  <span className="home-streak-text">
                    {t.bestStreakLabel(streakStats.bestWinStreak)}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="home-mode-tabs" role="tablist" aria-label={t.homeTitle}>
            <button
              type="button"
              id="btn-home-tab-play"
              role="tab"
              aria-selected={activeTab === 'play'}
              className={`home-mode-tab ${activeTab === 'play' ? 'active' : ''}`}
              onClick={() => setActiveTab('play')}
            >
              <span>{t.homeTabPlay}</span>
            </button>
            <button
              type="button"
              id="btn-home-tab-train"
              role="tab"
              aria-selected={activeTab === 'train'}
              className={`home-mode-tab ${activeTab === 'train' ? 'active' : ''}`}
              onClick={() => setActiveTab('train')}
            >
              <span>{t.homeTabTrain}</span>
              <span className={`home-mode-tab-meta ${dailyDone ? 'is-complete' : ''}`}>
                {trainTabSummary}
              </span>
            </button>
          </div>
        </header>

        {activeTab === 'play' ? (
          <>
            <div className="home-grid">
              {/* Left column: Side, AI ELO (400-3500+ manual), Compact Dropdowns for Goal & Style */}
              <div className="home-panel">
                <div className="home-block">
                  <div className="home-block-head">
                    <span className="home-label">{t.sideLabel}</span>
                  </div>
                  <div className="home-side-row">
                    <button
                      type="button"
                      className={`home-choice-btn ${side === 'w' ? 'active' : ''}`}
                      onClick={() => setSide('w')}
                    >
                      <span className="home-piece-glyph" aria-hidden="true">♔</span>
                      <span>{t.playWhite}</span>
                    </button>
                    <button
                      type="button"
                      className={`home-choice-btn ${side === 'b' ? 'active' : ''}`}
                      onClick={() => setSide('b')}
                    >
                      <span className="home-piece-glyph" aria-hidden="true">♚</span>
                      <span>{t.playBlack}</span>
                    </button>
                  </div>
                </div>

                <div className="home-block">
                  <div className="home-block-head">
                    <span className="home-label">{t.eloLabel}</span>
                    <span className="home-hint">{t.eloStepHint}</span>
                  </div>
                  <EloControl value={elo} locale={locale} onChange={handleEloChange} idPrefix="home-elo" />
                </div>

                <div className="home-select-row">
                  <label className="home-select-field">
                    <span className="home-label">{t.goalLabel}</span>
                    <select
                      className="sanctum-select"
                      value={trainingGoal}
                      onChange={(e) => setTrainingGoal(e.target.value as TrainingGoalId)}
                    >
                      {TRAINING_GOALS.map((g) => {
                        const gName = isEn ? TRAINING_GOAL_EN[g.id]?.name || g.englishName : g.name;
                        return (
                          <option key={g.id} value={g.id}>
                            {gName}
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  <label className="home-select-field">
                    <span className="home-label">{t.styleLabel}</span>
                    <select
                      className="sanctum-select"
                      value={mode}
                      onChange={(e) => setMode(e.target.value as TrainingModeId)}
                    >
                      {TRAINING_MODES.map((m) => {
                        const mText = isEn ? TRAINING_MODE_EN[m.id] || m : m;
                        return (
                          <option key={m.id} value={m.id}>
                            {mText.name}
                          </option>
                        );
                      })}
                    </select>
                  </label>
                </div>

                <label className="home-sparring-check">
                  <input
                    type="checkbox"
                    checked={sparringEnabled}
                    onChange={(e) => setSparringEnabled(e.target.checked)}
                  />
                  <span>{t.sparringHomeToggle}</span>
                </label>
              </div>

              {/* Right column: Time Control, Piece Style & Material Theme */}
              <div className="home-panel">
                <div className="home-block">
                  <div className="home-block-head">
                    <span className="home-label">{t.timeLabel}</span>
                  </div>
                  <div className="home-tc-grid">
                    {TIME_CONTROLS.map((tc) => {
                      const tcLabel = isEn ? TIME_CONTROL_EN[tc.id]?.label || tc.label : tc.label;
                      return (
                        <button
                          key={tc.id}
                          type="button"
                          className={`home-tc-btn compact ${timeControlId === tc.id ? 'active' : ''}`}
                          onClick={() => setTimeControlId(tc.id)}
                        >
                          <span className="home-tc-code">{tcLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="home-block">
                  <div className="home-block-head">
                    <span className="home-label">{t.pieceSetLabel}</span>
                  </div>
                  <div className="piece-set-grid">
                    {PIECE_SETS.map((ps) => (
                      <button
                        key={ps.id}
                        type="button"
                        className={`piece-set-btn compact ${pieceSetId === ps.id ? 'active' : ''}`}
                        onClick={() => {
                          setPieceSetId(ps.id);
                          onPreviewPieceSet(ps.id);
                        }}
                      >
                        <span className="piece-set-icon" aria-hidden="true">
                          {ps.id === 'classic_staunton' ? '♔' : '⚔'}
                        </span>
                        <span className="piece-set-name">
                          {isEn ? ps.englishName : ps.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="home-block">
                  <div className="home-block-head">
                    <span className="home-label">{t.themeLabel}</span>
                  </div>
                  <div className="home-theme-grid">
                    {PIECE_THEMES.map((theme) => {
                      const thText = isEn ? THEME_EN[theme.id] || theme : theme;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          className={`sanctum-theme-btn compact ${themeId === theme.id ? 'active' : ''}`}
                          onClick={() => {
                            setThemeId(theme.id);
                            onPreviewTheme(theme.id);
                          }}
                        >
                          <div className="sanctum-swatches" aria-hidden="true">
                            <span style={{ backgroundColor: theme.swatchWhite }} />
                            <span style={{ backgroundColor: theme.swatchBlack }} />
                            <span style={{ backgroundColor: theme.swatchAccent }} />
                          </div>
                          <span className="sanctum-theme-name">{thText.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <footer className="home-actions home-actions-play">
              <button
                type="button"
                id="btn-home-start-match"
                className="home-primary-cta"
                onClick={() =>
                  onStartMatch({
                    side,
                    elo: latestEloRef.current,
                    mode,
                    trainingGoal,
                    timeControlId,
                    pieceSetId,
                    themeId,
                    sparringMode: sparringEnabled,
                  })
                }
              >
                {t.startMatch}
              </button>

              <div className="home-play-shortcuts">
                <button
                  type="button"
                  id="btn-home-daily-shortcut"
                  className="home-sec-btn"
                  onClick={onOpenDailyTraining}
                >
                  <span className="hub-shortcut-glyph" aria-hidden="true">✦</span>
                  <span>{isEn ? 'Daily Puzzles' : '今日训练'}</span>
                  <span className={`home-shortcut-stat ${dailyDone ? 'is-complete' : ''}`}>
                    {dailyDone ? `✓ ${dailyCompletedCount}/${dailyTotal}` : `${dailyCompletedCount}/${dailyTotal}`}
                  </span>
                </button>
                <button
                  type="button"
                  id="btn-home-open-train-tab"
                  className="home-sec-btn home-sec-ghost"
                  onClick={() => setActiveTab('train')}
                >
                  <span>{t.hubAllTrainingBtn}</span>
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            </footer>
          </>
        ) : (
          <TrainingHubContent
            variant="home"
            locale={locale}
            dailyPack={dailyPack}
            dailyCompletedCount={dailyCompletedCount}
            dailyStreakDays={dailyStreakDays}
            dueMistakeCount={dueMistakeCount}
            totalMistakeCount={totalMistakeCount}
            matchCount={matchCount}
            unlockedBadgeCount={unlockedCount}
            onOpenDailyTraining={onOpenDailyTraining}
            onOpenOpeningTrainer={onOpenOpeningTrainer}
            onOpenMistakes={onOpenMistakes}
            onStartVisionDrill={onStartVisionDrill}
            onOpenMasterTheater={onOpenMasterTheater}
            onOpenHistory={onOpenHistory}
            onOpenChessComCoach={onOpenChessComCoach}
            onEnterTrophyWall={onEnterTrophyWall}
          />
        )}
      </div>
    </div>
  );
};
