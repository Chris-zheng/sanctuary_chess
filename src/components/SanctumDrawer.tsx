import React from 'react';
import {
  ENDGAME_DRILLS,
  TRAINING_GOALS,
  TRAINING_MODES,
  type TrainingGoalId,
  type TrainingModeId,
  getTrainingGoal,
  getTrainingMode,
} from '../ai/trainingData';
import { PIECE_THEMES } from '../themes/pieceThemes';
import { PIECE_SETS, type PieceSetId } from '../themes/pieceSets';
import { type MatchRecord, TIME_CONTROLS } from '../data/matchRecords';
import {
  ENDGAME_DRILL_EN,
  type Locale,
  THEME_EN,
  TIME_CONTROL_EN,
  TRAINING_GOAL_EN,
  TRAINING_MODE_EN,
  UI_TEXT,
} from '../i18n/locale';
import type { BoardMinimapState } from './BoardMinimap';
import { EloControl } from './EloControl';
import type { PieceBadgeMode } from '../vfx/pieceReadability';
import type { ChronicleMode } from '../ai/moveChronicle';
import type { DeliberateCandidateState, VisionDrillUiState } from './OtbVisionOverlay';
import type { OpeningCourseUiState, SparringUiState } from './SparringCoachOverlay';
import type {
  SparringInterventionMode,
  SparringStrictness,
  SparringThreatTiming,
} from '../../shared/sparringCoach';
import {
  DEFAULT_LIGHTING_CONFIG,
  LIGHTING_PRESETS,
  type LightingConfig,
  type LightingPresetId,
} from '../vfx/lightingConfig';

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
  tournamentFocusMode?: boolean;
  deliberateMode?: boolean;
  deliberateCandidate?: DeliberateCandidateState | null;
  deliberateStats?: { reviewed: number; reconsidered: number; threatsSpotted: number };
  visionDrill?: VisionDrillUiState;
  sparring?: SparringUiState;
  openingCourse?: OpeningCourseUiState;
  aiThinking: boolean;
  activePieceSetId: PieceSetId;
  activeThemeId: string;
  lighting?: LightingConfig;
  graphicsQuality?: 'auto' | 'balanced' | 'ultra';
  isLiteGraphics?: boolean;
  cathedralLoaded?: boolean;
  statuesLoaded?: boolean;
  audioEnabled: boolean;
  audioAmbienceEnabled?: boolean;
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
  onSelectPieceSet: (pieceSetId: PieceSetId) => void;
  onSelectTheme: (themeId: string) => void;
  onToggleAudio: (enabled: boolean) => void;
  onToggleAmbience: (enabled: boolean) => void;
  onChangeVolume: (volume: number) => void;
  onToggleVfx: (enabled: boolean) => void;
  onSelectBadgeMode: (mode: PieceBadgeMode) => void;
  onSelectChronicleMode: (mode: ChronicleMode) => void;
  onToggleTournamentFocus: (enabled: boolean) => void;
  onToggleDeliberateMode: (enabled: boolean) => void;
  onStartVisionDrill: () => void;
  onToggleSparringMode: (enabled: boolean) => void;
  onSelectSparringStrictness: (level: SparringStrictness) => void;
  onSelectSparringIntervention?: (mode: SparringInterventionMode) => void;
  onSelectSparringThreatTiming?: (timing: SparringThreatTiming) => void;
  onToggleSparringShowLiveDots?: (enabled: boolean) => void;
  onToggleSparringThreatRadar?: (enabled: boolean) => void;
  onOpenOpeningTrainer: () => void;
  onOpenMasterTheater: () => void;
  onSelectGraphicsQuality?: (mode: 'auto' | 'balanced' | 'ultra') => void;
  onSelectLightingPreset?: (preset: LightingPresetId) => void;
  onUpdateLighting?: (partial: Partial<LightingConfig>) => void;
  onResetLighting?: () => void;
}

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
  onSelectPieceSet,
  onSelectTheme,
  onToggleAudio,
  onToggleAmbience,
  onChangeVolume,
  onToggleVfx,
  onSelectBadgeMode,
  onSelectChronicleMode,
  onToggleTournamentFocus,
  onToggleDeliberateMode,
  onStartVisionDrill,
  onToggleSparringMode,
  onSelectSparringStrictness,
  onSelectSparringIntervention,
  onSelectSparringThreatTiming,
  onToggleSparringShowLiveDots,
  onToggleSparringThreatRadar,
  onOpenOpeningTrainer,
  onOpenMasterTheater,
  onSelectGraphicsQuality,
  onSelectLightingPreset,
  onUpdateLighting,
  onResetLighting,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];
  const lighting = config.lighting || DEFAULT_LIGHTING_CONFIG;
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
          {/* 1. AI ELO Rating Section (400–3500+, step 100) */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.eloLabel}</span>
              <span className="sanctum-meta-text">{t.eloStepHint}</span>
            </div>

            <EloControl
              value={config.aiElo}
              locale={locale}
              onChange={onSelectElo}
              idPrefix="drawer-elo"
            />
          </section>

          <hr className="sanctum-hr" />

          {/* 2. Opening Goal & Training Style Dropdowns */}
          <section className="sanctum-section">
            <label className="sanctum-select-field">
              <div className="sanctum-section-head">
                <span className="sanctum-label">{t.goalLabel}</span>
              </div>
              <select
                className="sanctum-select"
                value={config.aiTrainingGoal || 'adaptive_mix'}
                onChange={(e) => onSelectTrainingGoal(e.target.value as TrainingGoalId)}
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
              <span className="sanctum-select-hint">{currentGoalText.repertoirePreview}</span>
            </label>

            <label className="sanctum-select-field">
              <div className="sanctum-section-head">
                <span className="sanctum-label">{t.styleLabel}</span>
                <span className="sanctum-meta-text">{currentModeText.targetSkill}</span>
              </div>
              <select
                className="sanctum-select"
                value={config.aiTrainingMode}
                onChange={(e) => onSelectMode(e.target.value as TrainingModeId)}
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
              <span className="sanctum-select-hint">{currentModeText.description}</span>
            </label>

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

          {/* 3. Piece Style & Material Themes */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.pieceSetLabel}</span>
              <span className="sanctum-meta-text">{t.drawerInstantApplies}</span>
            </div>

            <div className="piece-set-grid">
              {PIECE_SETS.map((ps) => {
                const active = (config.activePieceSetId || 'classic_staunton') === ps.id;
                return (
                  <button
                    key={ps.id}
                    type="button"
                    className={`piece-set-btn ${active ? 'active' : ''}`}
                    onClick={() => onSelectPieceSet(ps.id)}
                  >
                    <span className="piece-set-icon" aria-hidden="true">
                      {ps.id === 'classic_staunton' ? '♔' : '⚔'}
                    </span>
                    <div className="piece-set-text">
                      <span className="piece-set-name">
                        {isEn ? ps.englishName : ps.name}
                      </span>
                      <span className="piece-set-sub">
                        {isEn ? ps.englishSubtitle : ps.subtitle}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="sanctum-section-head sanctum-section-head-spaced">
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

          {/* 3.5 OTB 3D Deliberate Training Arena */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.otbSectionTitle}</span>
              <span className="sanctum-meta-text">{t.otbSectionSub}</span>
            </div>

            <div className="sanctum-toggle-row">
              <div className="sanctum-toggle-copy">
                <span className="sanctum-toggle-name">{t.otbFocusLabel}</span>
                <span className="sanctum-select-hint">{t.otbFocusDesc}</span>
              </div>
              <button
                type="button"
                id="btn-otb-focus-toggle"
                className={`sanctum-switch ${config.tournamentFocusMode ? 'on' : ''}`}
                onClick={() => onToggleTournamentFocus(!config.tournamentFocusMode)}
                aria-pressed={Boolean(config.tournamentFocusMode)}
              >
                {config.tournamentFocusMode ? t.stateOn : t.stateOff}
              </button>
            </div>

            <div className="sanctum-toggle-row">
              <div className="sanctum-toggle-copy">
                <span className="sanctum-toggle-name">{t.otbDeliberateLabel}</span>
                <span className="sanctum-select-hint">{t.otbDeliberateDesc}</span>
              </div>
              <button
                type="button"
                id="btn-otb-deliberate-toggle"
                className={`sanctum-switch ${config.deliberateMode ? 'on' : ''}`}
                onClick={() => onToggleDeliberateMode(!config.deliberateMode)}
                aria-pressed={Boolean(config.deliberateMode)}
              >
                {config.deliberateMode ? t.stateOn : t.stateOff}
              </button>
            </div>

            <button
              type="button"
              id="btn-otb-vision-start"
              className={`sanctum-drill-item ${config.visionDrill?.active ? 'active' : ''}`}
              onClick={() => {
                onStartVisionDrill();
                onClose();
              }}
            >
              <span className="sanctum-drill-name">{t.otbVisionLaunchBtn}</span>
              <span className="sanctum-drill-sub">{t.otbVisionLaunchSub}</span>
            </button>
          </section>

          <hr className="sanctum-hr" />

          {/* 3.6 Phase 4A: Live Guided Sparring & Classic Opening Courses */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.sparringCoachTitle}</span>
            </div>

            <div className="sanctum-toggle-row">
              <span className="sanctum-toggle-name">{t.sparringModeLabel}</span>
              <button
                type="button"
                id="btn-drawer-sparring-toggle"
                className={`sanctum-switch ${config.sparring?.enabled ? 'on' : ''}`}
                onClick={() => onToggleSparringMode(!config.sparring?.enabled)}
                aria-pressed={Boolean(config.sparring?.enabled)}
              >
                {config.sparring?.enabled ? t.stateOn : t.stateOff}
              </button>
            </div>
            <span className="sanctum-select-hint">{t.sparringModeHint}</span>

            {config.sparring?.enabled && (() => {
              const activeIntervention: SparringInterventionMode =
                config.sparring?.intervention || 'quiet';
              const activeThreatTiming: SparringThreatTiming =
                config.sparring?.threatTiming ||
                (config.sparring?.threatRadar === false ? 'off' : 'on_demand');
              const showLiveDots = config.sparring?.showLiveDots !== false;

              const interventionDesc =
                activeIntervention === 'quiet'
                  ? t.sparringInterventionHintQuiet
                  : activeIntervention === 'blunder_only'
                  ? t.sparringInterventionHintBlunder
                  : t.sparringInterventionHintActive;

              const threatTimingDesc =
                activeThreatTiming === 'off'
                  ? t.sparringThreatTimingHintOff
                  : activeThreatTiming === 'on_demand'
                  ? t.sparringThreatTimingHintOnDemand
                  : activeThreatTiming === 'after_think'
                  ? t.sparringThreatTimingHintAfterThink
                  : t.sparringThreatTimingHintImmediate;

              return (
                <div className="sanctum-sparring-card">
                  {onSelectSparringIntervention && (
                    <div className="sanctum-seg-block">
                      <span className="sanctum-toggle-name">{t.sparringInterventionLabel}</span>
                      <div className="sanctum-seg-group" role="group" aria-label={t.sparringInterventionLabel}>
                        {(['quiet', 'blunder_only', 'active'] as SparringInterventionMode[]).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            id={`btn-drawer-sparring-intv-${mode}`}
                            className={`sanctum-seg-btn ${activeIntervention === mode ? 'active' : ''}`}
                            onClick={() => onSelectSparringIntervention(mode)}
                          >
                            {mode === 'quiet'
                              ? t.sparringInterventionQuiet
                              : mode === 'blunder_only'
                              ? t.sparringInterventionBlunder
                              : t.sparringInterventionActive}
                          </button>
                        ))}
                      </div>
                      <span className="sanctum-select-hint">{interventionDesc}</span>
                    </div>
                  )}

                  {onSelectSparringThreatTiming ? (
                    <div className="sanctum-seg-block">
                      <span className="sanctum-toggle-name">{t.sparringThreatTimingLabel}</span>
                      <div
                        className="sanctum-seg-group sanctum-seg-4"
                        role="group"
                        aria-label={t.sparringThreatTimingLabel}
                      >
                        {(['off', 'on_demand', 'after_think', 'immediate'] as SparringThreatTiming[]).map((timing) => (
                          <button
                            key={timing}
                            type="button"
                            id={`btn-drawer-sparring-threat-${timing}`}
                            className={`sanctum-seg-btn ${activeThreatTiming === timing ? 'active' : ''}`}
                            onClick={() => onSelectSparringThreatTiming(timing)}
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
                      <span className="sanctum-select-hint">{threatTimingDesc}</span>
                    </div>
                  ) : (
                    onToggleSparringThreatRadar && (
                      <>
                        <div className="sanctum-toggle-row">
                          <span className="sanctum-toggle-name">{t.sparringThreatRadarLabel}</span>
                          <button
                            type="button"
                            id="btn-drawer-sparring-threat-radar"
                            className={`sanctum-switch ${config.sparring?.threatRadar !== false ? 'on' : ''}`}
                            onClick={() => onToggleSparringThreatRadar(config.sparring?.threatRadar === false)}
                            aria-pressed={config.sparring?.threatRadar !== false}
                          >
                            {config.sparring?.threatRadar !== false ? t.stateOn : t.stateOff}
                          </button>
                        </div>
                        <span className="sanctum-select-hint">{t.sparringThreatRadarHint}</span>
                      </>
                    )
                  )}

                  {onToggleSparringShowLiveDots && (
                    <div className="sanctum-seg-block">
                      <div className="sanctum-toggle-row">
                        <span className="sanctum-toggle-name">{t.sparringLiveDotsLabel}</span>
                        <button
                          type="button"
                          id="btn-drawer-sparring-live-dots"
                          className={`sanctum-switch ${showLiveDots ? 'on' : ''}`}
                          onClick={() => onToggleSparringShowLiveDots(!showLiveDots)}
                          aria-pressed={showLiveDots}
                        >
                          {showLiveDots ? t.stateOn : t.stateOff}
                        </button>
                      </div>
                      <span className="sanctum-select-hint">{t.sparringLiveDotsHint}</span>
                    </div>
                  )}

                  <div className="sanctum-seg-block">
                    <span className="sanctum-toggle-name">{t.sparringStrictnessLabel}</span>
                    <div className="sanctum-seg-group" role="group" aria-label={t.sparringStrictnessLabel}>
                      {(['gentle', 'strict'] as SparringStrictness[]).map((level) => (
                        <button
                          key={level}
                          type="button"
                          id={`btn-drawer-sparring-strict-${level}`}
                          className={`sanctum-seg-btn ${
                            (config.sparring?.strictness || 'gentle') === level ? 'active' : ''
                          }`}
                          onClick={() => onSelectSparringStrictness(level)}
                        >
                          {level === 'gentle' ? t.sparringGentle : t.sparringStrict}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })()}

            <button
              type="button"
              id="btn-drawer-opening-trainer"
              className="sanctum-drill-item"
              onClick={() => {
                onClose();
                onOpenOpeningTrainer();
              }}
            >
              <span className="sanctum-drill-name">{t.openingLaunchDrawerBtn}</span>
              <span className="sanctum-drill-sub">{t.openingLaunchDrawerSub}</span>
            </button>

            <button
              type="button"
              id="btn-drawer-master-theater"
              className="sanctum-drill-item"
              onClick={() => {
                onClose();
                onOpenMasterTheater();
              }}
            >
              <span className="sanctum-drill-name">{t.masterLaunchDrawerBtn}</span>
              <span className="sanctum-drill-sub">{t.masterLaunchDrawerSub}</span>
            </button>
          </section>

          <hr className="sanctum-hr" />

          {/* 4. Sound & Magic VFX Controls */}
          <section className="sanctum-section">
            <div className="sanctum-section-head">
              <span className="sanctum-label">{t.drawerAudioVfx}</span>
              <span className="sanctum-meta-text">{t.drawerSoundHint}</span>
            </div>

            <div className="sanctum-toggle-row">
              <span className="sanctum-toggle-name">{t.drawerSoundLabel}</span>
              <button
                type="button"
                id="btn-drawer-audio-toggle"
                className={`sanctum-switch ${config.audioEnabled ? 'on' : ''}`}
                onClick={() => onToggleAudio(!config.audioEnabled)}
                aria-pressed={config.audioEnabled}
              >
                {config.audioEnabled ? t.stateOn : t.stateMuted}
              </button>
            </div>

            {config.audioEnabled && (
              <>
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

                <div className="sanctum-toggle-row">
                  <span className="sanctum-toggle-name">{t.drawerAmbienceLabel}</span>
                  <button
                    type="button"
                    className={`sanctum-switch ${config.audioAmbienceEnabled ? 'on' : ''}`}
                    onClick={() => onToggleAmbience(!config.audioAmbienceEnabled)}
                    aria-pressed={Boolean(config.audioAmbienceEnabled)}
                  >
                    {config.audioAmbienceEnabled ? t.stateOn : t.stateOff}
                  </button>
                </div>
              </>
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

            {onSelectGraphicsQuality && (
              <div className="sanctum-seg-block">
                <span className="sanctum-toggle-name">
                  {isEn ? '3D Performance' : '3D 画质档位'}
                </span>
                <div
                  className="sanctum-seg-group"
                  role="group"
                  aria-label={isEn ? '3D Performance' : '3D 画质档位'}
                >
                  {(['auto', 'balanced', 'ultra'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={`sanctum-seg-btn ${(config.graphicsQuality || 'auto') === mode ? 'active' : ''}`}
                      onClick={() => onSelectGraphicsQuality(mode)}
                    >
                      {mode === 'auto'
                        ? isEn
                          ? 'Auto'
                          : '自动适配'
                        : mode === 'balanced'
                        ? isEn
                          ? 'Fast'
                          : '轻量极速'
                        : isEn
                        ? 'Ultra'
                        : '完整画质'}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {(onSelectLightingPreset || onUpdateLighting) && (
            <section className="sanctum-section" id="sanctum-lighting-section">
              <div className="sanctum-section-head">
                <h3>{t.secLighting}</h3>
                {onResetLighting && (
                  <button
                    type="button"
                    id="btn-lighting-reset"
                    className="sanctum-link-btn"
                    onClick={onResetLighting}
                  >
                    {t.lightingReset}
                  </button>
                )}
              </div>

              {onSelectLightingPreset && (
                <div className="lighting-preset-grid" role="group" aria-label={t.lightingPresetLabel}>
                  {LIGHTING_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      id={`btn-lighting-preset-${preset.id}`}
                      className={`lighting-preset-btn ${lighting.preset === preset.id ? 'active' : ''}`}
                      onClick={() => onSelectLightingPreset(preset.id)}
                    >
                      <span className={`lighting-swatch lighting-swatch-${preset.id}`} aria-hidden="true" />
                      <span className="lighting-preset-copy">
                        <span className="lighting-preset-name">
                          {isEn ? preset.labelEn : preset.labelZh}
                        </span>
                        <span className="lighting-preset-desc">
                          {isEn ? preset.descEn : preset.descZh}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {onUpdateLighting && (
                <div className="lighting-sliders-stack">
                  <div className="sanctum-volume-row">
                    <span>{t.lightingBrightness}</span>
                    <input
                      id="slider-lighting-brightness"
                      type="range"
                      min={65}
                      max={165}
                      step={5}
                      value={Math.round(lighting.brightness * 100)}
                      onChange={(e) =>
                        onUpdateLighting({ brightness: Number(e.target.value) / 100 })
                      }
                      aria-label={t.lightingBrightness}
                    />
                    <span className="sanctum-volume-val">{Math.round(lighting.brightness * 100)}%</span>
                  </div>

                  <div className="sanctum-volume-row">
                    <span>{t.lightingTorch}</span>
                    <input
                      id="slider-lighting-torch"
                      type="range"
                      min={0}
                      max={160}
                      step={5}
                      value={Math.round(lighting.torchIntensity * 100)}
                      onChange={(e) =>
                        onUpdateLighting({ torchIntensity: Number(e.target.value) / 100 })
                      }
                      aria-label={t.lightingTorch}
                    />
                    <span className="sanctum-volume-val">
                      {Math.round(lighting.torchIntensity * 100)}%
                    </span>
                  </div>

                  <div className="sanctum-volume-row">
                    <span>{t.lightingGodRays}</span>
                    <input
                      id="slider-lighting-godrays"
                      type="range"
                      min={0}
                      max={150}
                      step={5}
                      value={Math.round(lighting.godRays * 100)}
                      onChange={(e) =>
                        onUpdateLighting({ godRays: Number(e.target.value) / 100 })
                      }
                      aria-label={t.lightingGodRays}
                    />
                    <span className="sanctum-volume-val">{Math.round(lighting.godRays * 100)}%</span>
                  </div>

                  <label className="sanctum-toggle-row">
                    <div>
                      <span className="sanctum-toggle-name">{t.lightingShadows}</span>
                      <span className="sanctum-toggle-sub">{t.lightingShadowsSub}</span>
                    </div>
                    <input
                      id="toggle-lighting-shadows"
                      type="checkbox"
                      checked={Boolean(lighting.shadowsEnabled)}
                      onChange={(e) => onUpdateLighting({ shadowsEnabled: e.target.checked })}
                    />
                  </label>
                </div>
              )}
            </section>
          )}
        </div>
      </aside>
    </>
  );
};
