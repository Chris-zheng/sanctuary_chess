import React from 'react';
import {
  ELO_PRESETS,
  ENDGAME_DRILLS,
  TRAINING_GOALS,
  TRAINING_MODES,
  TrainingGoalId,
  TrainingModeId,
  getEloPreset,
  getTrainingGoal,
  getTrainingMode,
} from '../ai/trainingData';
import { PIECE_THEMES } from '../themes/pieceThemes';
import { MatchRecord, TIME_CONTROLS } from '../data/matchRecords';
import {
  ELO_TIER_EN,
  ENDGAME_DRILL_EN,
  Locale,
  THEME_EN,
  TIME_CONTROL_EN,
  TRAINING_GOAL_EN,
  TRAINING_MODE_EN,
  UI_TEXT,
} from '../i18n/locale';
import type { BoardMinimapState } from './BoardMinimap';
import type { PieceBadgeMode } from '../vfx/pieceReadability';
import type { ChronicleMode } from '../ai/moveChronicle';

export interface LiveEvalState {
  cpWhite: number;
  isMate: boolean;
  mateWhite: number | null;
  winPctWhite: number;
}

export interface MaterialDiffState {
  whiteAdvantage: number;
  whiteScore: number;
  blackScore: number;
}

export interface EngineConfigState {
  aiElo: number;
  aiEloLabel: string;
  aiEloTier: string;
  aiTrainingMode: TrainingModeId;
  aiTrainingName: string;
  aiTrainingGoal: TrainingGoalId;
  aiTrainingGoalName: string;
  locale: Locale;
  pieceBadgeMode: PieceBadgeMode;
  pieceBadgesEnabled: boolean;
  chronicleMode: ChronicleMode;
  moveChronicle: { text: string; seq: number } | null;
  liveEval: LiveEvalState;
  materialDiff: MaterialDiffState;
  activeCameraPreset: string;
  lockGlobalView?: boolean;
  aiThinking: boolean;
  activeThemeId: string;
  audioEnabled: boolean;
  audioVolume: number;
  vfxEnabled: boolean;
  detectedOpening: string | null;
  activeDrillId: string | null;
  playerColor: string;
  currentTurn: string;
  timeControlId: string;
  inHomeScreen: boolean;
  viewingTrophyWall: boolean;
  gameOver: boolean;
  moveCount: number;
  unlockedBadgeIds: string[];
  lastRecordedMatch: MatchRecord | null;
  lastNewlyUnlockedBadges: string[];
  gameEndMeta: {
    termination: string;
    winnerColor: string;
    result: string;
    matchId: string;
    newBadges: string[];
  } | null;
  boardMinimap?: BoardMinimapState;
}

interface SanctumDrawerProps {
  open: boolean;
  locale: Locale;
  config: EngineConfigState;
  onClose: () => void;
  onSelectElo: (elo: number) => void;
  onSelectMode: (mode: TrainingModeId) => void;
  onSelectTrainingGoal: (goal: TrainingGoalId) => void;
  onSelectTimeControl: (tcId: string) => void;
  onLoadDrill: (drillId: string) => void;
  onResetStandard: () => void;
  onSelectTheme: (themeId: string) => void;
  onToggleAudio: (enabled: boolean) => void;
  onChangeVolume: (volume: number) => void;
  onToggleVfx: (enabled: boolean) => void;
  onSelectBadgeMode: (mode: PieceBadgeMode) => void;
  onSelectChronicleMode: (mode: ChronicleMode) => void;
}

const QUICK_ELO_MARKS = [400, 800, 1200, 1600, 2000, 2500];

export const SanctumDrawer: React.FC<SanctumDrawerProps> = ({
  open,
  locale,
  config,
  onClose,
  onSelectElo,
  onSelectMode,
  onSelectTrainingGoal,
  onSelectTimeControl,
  onLoadDrill,
  onResetStandard,
  onSelectTheme,
  onToggleAudio,
  onChangeVolume,
  onToggleVfx,
  onSelectBadgeMode,
  onSelectChronicleMode,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];
  const eloIndex = Math.max(
    0,
    ELO_PRESETS.findIndex((p) => p.elo === config.aiElo)
  );
  const currentPreset = getEloPreset(config.aiElo);
  const currentTier = isEn ? ELO_TIER_EN[currentPreset.elo] || currentPreset.tier : currentPreset.tier;
  const currentMode = getTrainingMode(config.aiTrainingMode);
  const currentModeText = isEn
    ? TRAINING_MODE_EN[currentMode.id] || currentMode
    : currentMode;
  const currentGoal = getTrainingGoal(config.aiTrainingGoal || 'adaptive_mix');
  const currentGoalText = isEn
    ? TRAINING_GOAL_EN[currentGoal.id] || currentGoal
    : currentGoal;

  return (
    <>
      <div
        className={`sanctum-drawer-backdrop ${open ? 'open' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`sanctum-drawer ${open ? 'open' : ''}`}
        aria-label={t.drawerTitle}
        aria-hidden={!open}
      >
        <div className="sanctum-drawer-header">
          <div>
            <h2 className="sanctum-drawer-title">{t.drawerTitle}</h2>
            <p className="sanctum-drawer-sub">{t.drawerSub}</p>
          </div>
          <button
            type="button"
            className="sanctum-close-btn"
            onClick={onClose}
            aria-label={t.close}
          >
            ✕
          </button>
        </div>

        <div className="sanctum-drawer-body">
          {/* 1. AI ELO Rating Section */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.eloLabel}</span>
              <span className="sanctum-elo-readout">
                <strong>{currentPreset.label}</strong>
                <span className="sanctum-sep">·</span>
                <span>{currentTier}</span>
              </span>
            </div>

            <input
              type="range"
              className="sanctum-slider"
              min={0}
              max={ELO_PRESETS.length - 1}
              step={1}
              value={eloIndex}
              onChange={(e) => {
                const idx = parseInt(e.target.value, 10);
                const preset = ELO_PRESETS[idx];
                if (preset) onSelectElo(preset.elo);
              }}
              aria-label="AI ELO Rating"
            />

            <div className="sanctum-elo-ticks">
              {QUICK_ELO_MARKS.map((mark) => {
                const isActive = config.aiElo === mark;
                return (
                  <button
                    key={mark}
                    type="button"
                    className={`sanctum-tick-btn ${isActive ? 'active' : ''}`}
                    onClick={() => onSelectElo(mark)}
                  >
                    {mark === 2500 ? '2500+' : mark}
                  </button>
                );
              })}
            </div>
          </section>

          <hr className="sanctum-hr" />

          {/* 1.5 Specialized Training Goal (AI Opening Book Repertoire) */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.goalLabel}</span>
              <span className="sanctum-meta-text">{currentGoalText.name}</span>
            </div>

            <div className="sanctum-goal-list">
              {TRAINING_GOALS.map((g) => {
                const active = (config.aiTrainingGoal || 'adaptive_mix') === g.id;
                const gName = isEn ? TRAINING_GOAL_EN[g.id]?.name || g.englishName : g.name;
                const gRep = isEn
                  ? TRAINING_GOAL_EN[g.id]?.repertoirePreview || g.repertoirePreview
                  : g.repertoirePreview;
                return (
                  <button
                    key={g.id}
                    type="button"
                    className={`sanctum-goal-btn ${active ? 'active' : ''}`}
                    onClick={() => onSelectTrainingGoal(g.id)}
                  >
                    <div className="sanctum-goal-top">
                      <span className="sanctum-goal-name">{gName}</span>
                    </div>
                    <span className="sanctum-goal-rep">{gRep}</span>
                  </button>
                );
              })}
            </div>

            <p className="sanctum-mode-desc">{currentGoalText.description}</p>
          </section>

          <hr className="sanctum-hr" />

          {/* 2. Target Training Mode Section */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.styleLabel}</span>
              <span className="sanctum-meta-text">{currentModeText.targetSkill}</span>
            </div>

            <div className="sanctum-mode-grid">
              {TRAINING_MODES.map((m) => {
                const active = config.aiTrainingMode === m.id;
                const mText = isEn ? TRAINING_MODE_EN[m.id] || m : m;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`sanctum-mode-btn ${active ? 'active' : ''}`}
                    onClick={() => onSelectMode(m.id)}
                  >
                    <span className="sanctum-mode-name">{mText.name}</span>
                    <span className="sanctum-mode-tag">{mText.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <p className="sanctum-mode-desc">{currentModeText.description}</p>

            {config.aiTrainingMode === 'endgame' && (
              <div className="sanctum-drills-wrap">
                <div className="sanctum-drills-head">
                  <span className="sanctum-sub-label">{t.drawerDrillsHead}</span>
                  {config.activeDrillId && (
                    <button
                      type="button"
                      className="sanctum-link-btn"
                      onClick={onResetStandard}
                    >
                      {t.drawerBackStandard}
                    </button>
                  )}
                </div>
                <div className="sanctum-drills-list">
                  {ENDGAME_DRILLS.map((drill) => {
                    const active = config.activeDrillId === drill.id;
                    const dText = isEn ? ENDGAME_DRILL_EN[drill.id] || drill : drill;
                    return (
                      <button
                        key={drill.id}
                        type="button"
                        className={`sanctum-drill-item ${active ? 'active' : ''}`}
                        onClick={() => {
                          onLoadDrill(drill.id);
                          onClose();
                        }}
                      >
                        <span className="sanctum-drill-name">{dText.name}</span>
                        <span className="sanctum-drill-sub">{dText.subtitle}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          <hr className="sanctum-hr" />

          {/* 2.5 Time Control Selector */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.timeLabel}</span>
              <span className="sanctum-meta-text">{t.drawerNewGameApplies}</span>
            </div>
            <div className="sanctum-tc-grid">
              {TIME_CONTROLS.map((tc) => {
                const tcLabel = isEn ? TIME_CONTROL_EN[tc.id]?.label || tc.label : tc.label;
                return (
                  <button
                    key={tc.id}
                    type="button"
                    className={`sanctum-tick-btn ${config.timeControlId === tc.id ? 'active' : ''}`}
                    onClick={() => onSelectTimeControl(tc.id)}
                  >
                    {tcLabel}
                  </button>
                );
              })}
            </div>
          </section>

          <hr className="sanctum-hr" />

          {/* 3. Piece & Board Color Themes */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.themeLabel}</span>
              <span className="sanctum-meta-text">{t.drawerInstantApplies}</span>
            </div>

            <div className="sanctum-theme-grid">
              {PIECE_THEMES.map((theme) => {
                const active = config.activeThemeId === theme.id;
                const thText = isEn ? THEME_EN[theme.id] || theme : theme;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    className={`sanctum-theme-btn ${active ? 'active' : ''}`}
                    onClick={() => onSelectTheme(theme.id)}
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
          </section>

          <hr className="sanctum-hr" />

          {/* 4. Sound & Magic VFX Controls */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.drawerAudioVfx}</span>
            </div>

            <div className="sanctum-toggle-row">
              <span className="sanctum-toggle-name">{t.drawerSoundLabel}</span>
              <button
                type="button"
                className={`sanctum-switch ${config.audioEnabled ? 'on' : ''}`}
                onClick={() => onToggleAudio(!config.audioEnabled)}
                aria-pressed={config.audioEnabled}
              >
                {config.audioEnabled ? t.stateOn : t.stateMuted}
              </button>
            </div>

            {config.audioEnabled && (
              <div className="sanctum-volume-row">
                <span className="sanctum-meta-text">{t.drawerVolume}</span>
                <input
                  type="range"
                  className="sanctum-slider compact"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(config.audioVolume * 100)}
                  onChange={(e) => onChangeVolume(parseInt(e.target.value, 10) / 100)}
                  aria-label="Audio Volume"
                />
                <span className="sanctum-vol-num">{Math.round(config.audioVolume * 100)}%</span>
              </div>
            )}

            <div className="sanctum-toggle-row">
              <span className="sanctum-toggle-name">{t.drawerVfxLabel}</span>
              <button
                type="button"
                className={`sanctum-switch ${config.vfxEnabled ? 'on' : ''}`}
                onClick={() => onToggleVfx(!config.vfxEnabled)}
                aria-pressed={config.vfxEnabled}
              >
                {config.vfxEnabled ? t.stateOn : t.stateOff}
              </button>
            </div>

            <div className="sanctum-seg-block">
              <span className="sanctum-toggle-name">{t.drawerBadgesLabel}</span>
              <div className="sanctum-seg-group" role="group" aria-label={t.drawerBadgesLabel}>
                {(['off', 'hover', 'always'] as PieceBadgeMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`sanctum-seg-btn ${config.pieceBadgeMode === mode ? 'active' : ''}`}
                    onClick={() => onSelectBadgeMode(mode)}
                  >
                    {mode === 'off'
                      ? t.badgeModeOff
                      : mode === 'hover'
                      ? t.badgeModeHover
                      : t.badgeModeAlways}
                  </button>
                ))}
              </div>
            </div>

            <div className="sanctum-seg-block">
              <span className="sanctum-toggle-name">{t.drawerChronicleLabel}</span>
              <div className="sanctum-seg-group" role="group" aria-label={t.drawerChronicleLabel}>
                {(['off', 'key', 'all'] as ChronicleMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`sanctum-seg-btn ${config.chronicleMode === mode ? 'active' : ''}`}
                    onClick={() => onSelectChronicleMode(mode)}
                  >
                    {mode === 'off'
                      ? t.chronicleModeOff
                      : mode === 'key'
                      ? t.chronicleModeKey
                      : t.chronicleModeAll}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>
      </aside>
    </>
  );
};
