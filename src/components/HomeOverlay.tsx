import React, { useState } from 'react';
import {
  ELO_PRESETS,
  TRAINING_GOALS,
  TRAINING_MODES,
  TrainingGoalId,
  TrainingModeId,
  getEloPreset,
  getTrainingGoal,
  getTrainingMode,
} from '../ai/trainingData';
import { PIECE_THEMES } from '../themes/pieceThemes';
import { StreakStats, TIME_CONTROLS, TROPHY_BADGES } from '../data/matchRecords';
import type { CloudAccountState } from '../data/cloudAccount';
import type { EngineConfigState } from './SanctumDrawer';
import {
  ELO_TIER_EN,
  Locale,
  THEME_EN,
  TIME_CONTROL_EN,
  TRAINING_GOAL_EN,
  TRAINING_MODE_EN,
  UI_TEXT,
} from '../i18n/locale';

interface HomeOverlayProps {
  config: EngineConfigState;
  locale: Locale;
  onChangeLocale: (locale: Locale) => void;
  account: CloudAccountState;
  onOpenAccount: () => void;
  matchCount: number;
  streakStats: StreakStats;
  onStartMatch: (opts: {
    side: 'w' | 'b';
    elo: number;
    mode: TrainingModeId;
    trainingGoal: TrainingGoalId;
    timeControlId: string;
    themeId: string;
  }) => void;
  onPreviewTheme: (themeId: string) => void;
  onOpenHistory: () => void;
  onOpenChessComCoach: () => void;
  onEnterTrophyWall: () => void;
}

const HOME_ELO_MARKS = [400, 800, 1200, 1600, 2000, 2500];

export const HomeOverlay: React.FC<HomeOverlayProps> = ({
  config,
  locale,
  onChangeLocale,
  account,
  onOpenAccount,
  matchCount,
  streakStats,
  onStartMatch,
  onPreviewTheme,
  onOpenHistory,
  onOpenChessComCoach,
  onEnterTrophyWall,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];
  const [side, setSide] = useState<'w' | 'b'>(config.playerColor === 'b' ? 'b' : 'w');
  const [elo, setElo] = useState<number>(config.aiElo);
  const [mode, setMode] = useState<TrainingModeId>(config.aiTrainingMode);
  const [trainingGoal, setTrainingGoal] = useState<TrainingGoalId>(
    config.aiTrainingGoal || 'adaptive_mix'
  );
  const [timeControlId, setTimeControlId] = useState<string>(config.timeControlId || '15+10');
  const [themeId, setThemeId] = useState<string>(config.activeThemeId || 'sanctum');

  const eloIdx = Math.max(
    0,
    ELO_PRESETS.findIndex((p) => p.elo === elo)
  );
  const eloPreset = getEloPreset(elo);
  const eloTier = isEn ? ELO_TIER_EN[eloPreset.elo] || eloPreset.tier : eloPreset.tier;
  const modeInfo = getTrainingMode(mode);
  const modeText = isEn ? TRAINING_MODE_EN[modeInfo.id] || modeInfo : modeInfo;
  const goalInfo = getTrainingGoal(trainingGoal);
  const goalText = isEn ? TRAINING_GOAL_EN[goalInfo.id] || goalInfo : goalInfo;
  const unlockedCount = config.unlockedBadgeIds?.length || 0;

  return (
    <div className="home-overlay" role="dialog" aria-label={t.homeTitle}>
      <div className="home-scrim" aria-hidden="true" />
      <div className="home-shell">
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
          <h1 className="home-title">{t.homeTitle}</h1>
          <p className="home-subtitle">{t.homeSubtitle}</p>
          {(streakStats.currentCount > 0 || streakStats.bestWinStreak > 0) && (
            <div className="streak-strip home-streak-strip">
              {streakStats.currentType === 'win' && streakStats.currentCount > 0 && (
                <span className="streak-pill streak-win">
                  {t.winStreakBadge(streakStats.currentCount)}
                </span>
              )}
              {streakStats.currentType === 'loss' && streakStats.currentCount > 0 && (
                <span className="streak-pill streak-loss">
                  {t.lossStreakBadge(streakStats.currentCount)}
                </span>
              )}
              {streakStats.bestWinStreak > 0 && (
                <span className="streak-pill streak-best">
                  {t.bestStreakLabel(streakStats.bestWinStreak)}
                </span>
              )}
            </div>
          )}
        </header>

        <div className="home-grid">
          {/* Left column: Match Rules & AI */}
          <div className="home-panel">
            {/* Side Selection */}
            <div className="home-block">
              <div className="home-block-head">
                <span className="home-label">{t.sideLabel}</span>
                <span className="home-hint">{side === 'w' ? t.sideWhiteHint : t.sideBlackHint}</span>
              </div>
              <div className="home-side-row">
                <button
                  type="button"
                  className={`home-choice-btn ${side === 'w' ? 'active' : ''}`}
                  onClick={() => setSide('w')}
                >
                  <span className="home-piece-glyph">♔</span>
                  <span>{t.playWhite}</span>
                </button>
                <button
                  type="button"
                  className={`home-choice-btn ${side === 'b' ? 'active' : ''}`}
                  onClick={() => setSide('b')}
                >
                  <span className="home-piece-glyph">♚</span>
                  <span>{t.playBlack}</span>
                </button>
              </div>
            </div>

            {/* Time Control */}
            <div className="home-block">
              <div className="home-block-head">
                <span className="home-label">{t.timeLabel}</span>
                <span className="home-hint">{t.timeHint}</span>
              </div>
              <div className="home-tc-grid">
                {TIME_CONTROLS.map((tc) => {
                  const tcLabel = isEn ? TIME_CONTROL_EN[tc.id]?.label || tc.label : tc.label;
                  const tcCat = isEn ? TIME_CONTROL_EN[tc.id]?.category || tc.category : tc.category;
                  return (
                    <button
                      key={tc.id}
                      type="button"
                      className={`home-tc-btn ${timeControlId === tc.id ? 'active' : ''}`}
                      onClick={() => setTimeControlId(tc.id)}
                    >
                      <span className="home-tc-code">{tcLabel}</span>
                      <span className="home-tc-cat">{tcCat}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* AI ELO Slider */}
            <div className="home-block">
              <div className="home-block-head">
                <span className="home-label">{t.eloLabel}</span>
                <span className="home-elo-val">
                  <strong>{eloPreset.label}</strong> · {eloTier}
                </span>
              </div>
              <input
                type="range"
                className="sanctum-slider"
                min={0}
                max={ELO_PRESETS.length - 1}
                step={1}
                value={eloIdx}
                onChange={(e) => {
                  const p = ELO_PRESETS[parseInt(e.target.value, 10)];
                  if (p) setElo(p.elo);
                }}
                aria-label="Home AI ELO"
              />
              <div className="sanctum-elo-ticks">
                {HOME_ELO_MARKS.map((mark) => (
                  <button
                    key={mark}
                    type="button"
                    className={`sanctum-tick-btn ${elo === mark ? 'active' : ''}`}
                    onClick={() => setElo(mark)}
                  >
                    {mark === 2500 ? '2500+' : mark}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right column: Training Goal, Training Style & Theme */}
          <div className="home-panel">
            {/* Training Goal (AI Opening Book Preference) */}
            <div className="home-block">
              <div className="home-block-head">
                <span className="home-label">{t.goalLabel}</span>
                <span className="home-hint">{goalText.name}</span>
              </div>
              <div className="home-goal-grid">
                {TRAINING_GOALS.map((g) => {
                  const gName = isEn ? TRAINING_GOAL_EN[g.id]?.name || g.englishName : g.name;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      className={`home-goal-btn ${trainingGoal === g.id ? 'active' : ''}`}
                      onClick={() => setTrainingGoal(g.id)}
                    >
                      <span className="home-goal-cn">{gName}</span>
                    </button>
                  );
                })}
              </div>
              <p className="home-mode-desc">{goalText.repertoirePreview}</p>
            </div>

            {/* Training Style */}
            <div className="home-block">
              <div className="home-block-head">
                <span className="home-label">{t.styleLabel}</span>
                <span className="home-hint">{modeText.targetSkill}</span>
              </div>
              <div className="home-mode-grid">
                {TRAINING_MODES.map((m) => {
                  const mText = isEn ? TRAINING_MODE_EN[m.id] || m : m;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={`sanctum-mode-btn ${mode === m.id ? 'active' : ''}`}
                      onClick={() => setMode(m.id)}
                    >
                      <span className="sanctum-mode-name">{mText.name}</span>
                      <span className="sanctum-mode-tag">{mText.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
              <p className="home-mode-desc">{modeText.description}</p>
            </div>

            {/* Piece Theme with Live 3D Preview */}
            <div className="home-block">
              <div className="home-block-head">
                <span className="home-label">{t.themeLabel}</span>
                <span className="home-hint">{t.themeHint}</span>
              </div>
              <div className="home-theme-grid">
                {PIECE_THEMES.map((theme) => {
                  const thText = isEn ? THEME_EN[theme.id] || theme : theme;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      className={`sanctum-theme-btn ${themeId === theme.id ? 'active' : ''}`}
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
                      <div className="sanctum-theme-text">
                        <span className="sanctum-theme-name">{thText.name}</span>
                        <span className="sanctum-theme-sub">{thText.subtitle}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <footer className="home-actions">
          <button
            type="button"
            className="home-primary-cta"
            onClick={() => onStartMatch({ side, elo, mode, trainingGoal, timeControlId, themeId })}
          >
            {t.startMatch}
          </button>

          <div className="home-secondary-group">
            <button type="button" className="home-sec-btn" onClick={onOpenChessComCoach}>
              {t.homeChessComBtn}
            </button>
            <button type="button" className="home-sec-btn" onClick={onOpenHistory}>
              {t.historyBtn}
              <span className="home-count-num">{matchCount}</span>
            </button>
            <button type="button" className="home-sec-btn" onClick={onEnterTrophyWall}>
              {t.trophyBtn}
              <span className="home-count-num">
                {unlockedCount}/{TROPHY_BADGES.length}
              </span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};
