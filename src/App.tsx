import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './styles.css';
import { initWizardChess } from './wizardChessEngine.js';
import { SanctumDrawer, type EngineConfigState } from './components/SanctumDrawer';
import { HomeOverlay } from './components/HomeOverlay';
import type { HistoryModalTab } from './components/HistoryAnalysisModal';
import { BoardMinimap, type BoardMinimapState } from './components/BoardMinimap';
import { OtbVisionOverlay } from './components/OtbVisionOverlay';
import {
  SparringCoachOverlay,
  type SparringPromptState,
} from './components/SparringCoachOverlay';
import {
  LIGHTING_PRESETS,
  type LightingConfig,
  type LightingPresetId,
  loadStoredLightingConfig,
} from './vfx/lightingConfig';
import { buildPgnFromMatch, buildReplayFilename, triggerTextDownload } from './data/replayCodec';

const HistoryAnalysisModal = lazy(() =>
  import('./components/HistoryAnalysisModal').then((m) => ({ default: m.HistoryAnalysisModal }))
);
const AuthAccountModal = lazy(() =>
  import('./components/AuthAccountModal').then((m) => ({ default: m.AuthAccountModal }))
);
const OpeningTrainerModal = lazy(() =>
  import('./components/OpeningTrainerModal').then((m) => ({ default: m.OpeningTrainerModal }))
);
const MasterTheaterOverlay = lazy(() =>
  import('./components/MasterTheaterOverlay').then((m) => ({ default: m.MasterTheaterOverlay }))
);
const DailyTrainingModal = lazy(() =>
  import('./components/DailyTrainingModal').then((m) => ({ default: m.DailyTrainingModal }))
);
const TrainingHubModal = lazy(() =>
  import('./components/TrainingHubModal').then((m) => ({ default: m.TrainingHubModal }))
);
import {
  buildDailyTrainingPack,
  getLocalDateKey,
  type DailyTrainingTask,
} from '../shared/dailyTraining';
import {
  computeDailyStreak,
  getAllSolvedTaskIds,
  getRecentSolvedTaskIds,
  loadDailyTrainingState,
  markDailyTaskCompleted,
  setDailyTargetCount,
  type DailyTrainingStorageState,
} from './data/dailyTrainingStore';
import type { VisionDrillCategory } from '../shared/otbVisionDrill';
import type {
  SparringInterventionMode,
  SparringStrictness,
  SparringThreatTiming,
} from '../shared/sparringCoach';
import {
  type TrainingScheduleDay,
  clearChessComSessionCache,
  clearGuestCoachReport,
  loadGuestCoachReport,
  loadSavedCoachReport,
  saveCoachReport,
} from './ai/chessComCoach';
import { ENDGAME_DRILLS, type TrainingGoalId, type TrainingModeId } from './ai/trainingData';
import { analyzeMatchWithStockfish, ensureCoachingReport } from './ai/postGameAnalyzer';
import {
  type MatchAnalysisResult,
  type MatchRecord,
  TROPHY_BADGES,
  clearGuestProgress,
  computeStreakStats,
  loadGuestMatchHistory,
  loadGuestUnlockedBadges,
  loadMatchHistory,
  loadUnlockedBadges,
  replaceLocalMatchHistory,
  replaceLocalUnlockedBadges,
  updateMatchAnalysis,
} from './data/matchRecords';
import {
  type CloudAccountState,
  clearUserScopedCache,
  fetchSessionStatus,
  getActiveUserId,
  getCloudAccountState,
  pullCloudDatabase,
  pushBadgesToCloud,
  pushCoachReportToCloud,
  pushMatchesToCloud,
  markLocalePending,
  syncChessComFromServer,
  syncLichessFromServer,
  subscribeCloudAccount,
  updateCloudPreferences,
  updateWeeklyPlanItemStatus,
} from './data/cloudAccount';
import {
  addMistakeCards,
  extractMistakeCardsFromMatch,
  gradeMistakeCard,
  hydrateMistakeVaultFromCloud,
  loadMistakeVault,
} from './data/mistakeVault';
import type { MistakeCard } from '../shared/srs';
import type { SkillPrescription } from '../shared/skillProfile';
import { parseLaunchIntent } from '../shared/launchIntent';
import { type PieceBadgeMode, getStoredBadgeMode } from './vfx/pieceReadability';
import { type PieceSetId, getStoredPieceSetId } from './themes/pieceSets';
import { type ChronicleMode, getStoredChronicleMode } from './ai/moveChronicle';
import {
  BADGE_EN,
  ENDGAME_DRILL_EN,
  type Locale,
  TRAINING_GOAL_EN,
  TRAINING_MODE_EN,
  UI_TEXT,
  getStoredLocale,
  localizeOpeningName,
  setStoredLocale,
} from './i18n/locale';

interface WizardChessApi {
  toggleUI?: (force?: boolean) => void;
  setCameraPreset?: (preset: string) => void;
  toggleSide?: () => void;
  triggerAIMoveNow?: () => Promise<boolean>;
  setPieceSet?: (pieceSetId: PieceSetId) => void;
  setPieceTheme?: (themeId: string) => void;
  setLightingConfig?: (partial: Partial<LightingConfig>) => LightingConfig;
  setLightingPreset?: (preset: LightingPresetId) => LightingConfig;
  resetLightingConfig?: () => LightingConfig;
  saveCurrentGameReplay?: (
    customLabel?: string
  ) => { ok: boolean; record?: MatchRecord; alreadySaved?: boolean; reason?: string };
  setGraphicsQuality?: (mode: 'auto' | 'balanced' | 'ultra') => void;
  setAiElo?: (elo: number) => void;
  setTrainingMode?: (modeId: TrainingModeId) => void;
  setTrainingGoal?: (goalId: TrainingGoalId) => void;
  setLocale?: (locale: Locale) => void;
  setTimeControl?: (tcId: string) => void;
  loadEndgameDrill?: (drillId: string) => boolean;
  loadFenPosition?: (fen: string, preferredSide?: 'w' | 'b' | null, drillId?: string | null) => boolean;
  resetChessBoard?: (orientCamera?: boolean, preserveScript?: boolean) => void;
  startMatch?: (opts: {
    side?: 'w' | 'b';
    elo?: number;
    mode?: TrainingModeId;
    trainingGoal?: TrainingGoalId;
    timeControlId?: string;
    pieceSetId?: PieceSetId;
    themeId?: string;
    sparringMode?: boolean;
  }) => void;
  resignCurrentMatch?: () => void;
  abandonToHome?: () => void;
  enterTrophyWallView?: () => void;
  exitTrophyWallView?: (returnToHome?: boolean) => void;
  dismissEndBanner?: () => void;
  clearAllMatchHistory?: () => void;
  refreshExternalProgress?: (opts?: { resetLastMatch?: boolean }) => void;
  setAudioEnabled?: (enabled: boolean) => void;
  setAudioAmbienceEnabled?: (enabled: boolean) => void;
  setAudioVolume?: (volume: number) => void;
  setVfxEnabled?: (enabled: boolean) => void;
  setLockGlobalView?: (enabled: boolean) => void;
  setTournamentFocusMode?: (enabled: boolean) => void;
  setDeliberateMode?: (enabled: boolean) => void;
  confirmDeliberateMove?: () => boolean;
  cancelDeliberateMove?: () => boolean;
  markDeliberateThreat?: (r: number, c: number) => boolean;
  startOtbVisionDrill?: (category?: VisionDrillCategory) => unknown;
  nextOtbVisionChallenge?: () => unknown;
  revealOtbVisionTargets?: () => boolean;
  stopOtbVisionDrill?: () => boolean;
  setSparringMode?: (enabled: boolean) => boolean;
  setSparringStrictness?: (level: SparringStrictness) => SparringStrictness;
  setSparringIntervention?: (mode: SparringInterventionMode) => SparringInterventionMode;
  setSparringThreatRadar?: (enabled: boolean) => boolean;
  setSparringThreatTiming?: (timing: SparringThreatTiming) => SparringThreatTiming;
  setSparringShowLiveDots?: (enabled: boolean) => boolean;
  sparringRetryMove?: () => boolean;
  sparringRevealBest?: () => boolean;
  sparringAcceptBest?: () => boolean;
  sparringKeepMove?: () => boolean;
  sparringDemoRefutation?: () => boolean;
  sparringToggleThreatArrow?: () => boolean;
  sparringDismissThreat?: () => boolean;
  sparringMarkSavedToVault?: (plyOpt?: number | null) => boolean;
  sparringStepBack?: () => boolean;
  sparringStepForward?: () => boolean;
  sparringStepToPly?: (ply: number) => boolean;
  sparringExitReview?: () => boolean;
  sparringRetryFromReview?: () => boolean;
  sparringRevealLiveHint?: () => boolean;
  startOpeningCourse?: (courseId: string, opts?: { blindMode?: boolean }) => boolean;
  stopOpeningCourse?: () => boolean;
  revealOpeningHint?: () => boolean;
  toggleOpeningBlindMode?: (force?: boolean) => boolean;
  continueOpeningIntoSparring?: () => boolean;
  setBroadcastPosition?: (opts: {
    fen: string;
    lastMoveUci?: string | null;
    previewArrowUci?: string | null;
    orientation?: 'w' | 'b';
    resetCamera?: boolean;
  }) => boolean;
  exitBroadcastMode?: (returnToHome?: boolean) => boolean;
  continueBroadcastIntoSparring?: (fen: string, side?: 'w' | 'b' | null) => boolean;
  resetCameraView?: () => void;
  setPieceBadgeMode?: (mode: PieceBadgeMode) => void;
  setPieceBadgesEnabled?: (enabled: boolean) => void;
  setChronicleMode?: (mode: ChronicleMode) => void;
  handleBoardSquareClick?: (r: number, c: number) => boolean;
  setRenderPaused?: (paused: boolean) => void;
  getConfig?: () => EngineConfigState;
  subscribeConfig?: (fn: (cfg: EngineConfigState) => void) => () => void;
}

const AUTO_SKIP_HOME =
  typeof navigator !== 'undefined' &&
  (Boolean(navigator.webdriver) ||
    (typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('autotest') === '1'));

const INITIAL_LOCALE = getStoredLocale();

const EMPTY_MINIMAP: BoardMinimapState = {
  cells: Array.from({ length: 8 }, () => Array(8).fill(null)),
  selectedSquare: null,
  validMoves: [],
  lastMove: null,
  checkedKing: null,
};

const DEFAULT_CONFIG: EngineConfigState = {
  aiElo: 1200,
  aiEloLabel: '1200',
  aiEloTier: '俱乐部级',
  aiTrainingMode: 'balanced',
  aiTrainingName: '均衡实战',
  aiTrainingGoal: 'adaptive_mix',
  aiTrainingGoalName: '自由混合',
  locale: INITIAL_LOCALE,
  pieceBadgeMode: getStoredBadgeMode(),
  pieceBadgesEnabled: getStoredBadgeMode() !== 'off',
  chronicleMode: getStoredChronicleMode(),
  moveChronicle: null,
  liveEval: { cpWhite: 20, isMate: false, mateWhite: null, winPctWhite: 52 },
  materialDiff: { whiteAdvantage: 0, whiteScore: 39, blackScore: 39 },
  activeCameraPreset: 'top',
  lockGlobalView: false,
  tournamentFocusMode: false,
  deliberateMode: false,
  deliberateCandidate: null,
  deliberateStats: { reviewed: 0, reconsidered: 0, threatsSpotted: 0 },
  visionDrill: { active: false },
  sparring: {
    enabled: false,
    strictness: 'gentle',
    checking: false,
    prompt: null,
    retrying: false,
    praise: null,
    stats: { prompts: 0, selfCorrected: 0, acceptedBest: 0, savedMistakes: 0 },
  },
  openingCourse: { active: false },
  aiThinking: false,
  activePieceSetId: getStoredPieceSetId(),
  activeThemeId: 'classic_marble',
  audioEnabled: true,
  audioAmbienceEnabled: false,
  audioVolume: 0.7,
  vfxEnabled: true,
  detectedOpening: null,
  activeDrillId: null,
  playerColor: 'w',
  currentTurn: 'w',
  timeControlId: '15+10',
  inHomeScreen: !AUTO_SKIP_HOME,
  viewingTrophyWall: false,
  gameOver: false,
  moveCount: 0,
  unlockedBadgeIds: [],
  lastRecordedMatch: null,
  lastNewlyUnlockedBadges: [],
  gameEndMeta: null,
  boardMinimap: EMPTY_MINIMAP,
};

function getEngineApi(): WizardChessApi | undefined {
  return (window as unknown as { wizardChess?: WizardChessApi }).wizardChess;
}

function formatEvalLabel(evalState: EngineConfigState['liveEval'], equalText: string): string {
  if (!evalState) return '0.0';
  if (evalState.isMate && evalState.mateWhite !== null) {
    if (evalState.mateWhite === 0) return '#';
    const sign = evalState.mateWhite > 0 ? '+' : '-';
    return `${sign}M${Math.abs(evalState.mateWhite)}`;
  }
  const pawns = evalState.cpWhite / 100;
  if (Math.abs(pawns) < 0.15) return equalText;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

const GUEST_COACH_TIP_UNSEEN_KEY = 'wizard_chess_unseen_coach_tip_id';

function getCoachTipUnseenKey(userId: string | null = getActiveUserId()): string {
  return userId
    ? `wizard_chess_u_${userId}_unseen_coach_tip_id`
    : GUEST_COACH_TIP_UNSEEN_KEY;
}

interface CoachTipIndicatorState {
  matchId: string;
  playerAccuracy: number;
  unseen: boolean;
}

function readUnseenCoachTipId(): string | null {
  try {
    return localStorage.getItem(getCoachTipUnseenKey());
  } catch {
    return null;
  }
}

function writeUnseenCoachTipId(matchId: string | null): void {
  try {
    const key = getCoachTipUnseenKey();
    if (matchId) {
      localStorage.setItem(key, matchId);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage failures
  }
}

function deriveInitialCoachTip(list: MatchRecord[]): CoachTipIndicatorState | null {
  const latestAnalyzed = list.find((m) => Boolean(m.analysis));
  if (!latestAnalyzed || !latestAnalyzed.analysis) return null;
  const playerAccuracy =
    latestAnalyzed.playerColor === 'w'
      ? latestAnalyzed.analysis.whiteAccuracy
      : latestAnalyzed.analysis.blackAccuracy;
  const unseenId = readUnseenCoachTipId();
  return {
    matchId: latestAnalyzed.id,
    playerAccuracy,
    unseen: unseenId === latestAnalyzed.id,
  };
}

export default function App() {
  const initializedRef = useRef(false);
  const hudRightRef = useRef<HTMLDivElement | null>(null);
  const hintWrapRef = useRef<HTMLDivElement | null>(null);
  const chronicleTimerRef = useRef<number | null>(null);
  const lastChronicleSeqRef = useRef<number>(0);
  const autoAnalyzedMatchIdRef = useRef<string | null>(null);
  const bgAnalysisAbortRef = useRef<AbortController | null>(null);
  const historyModalOpenRef = useRef(false);
  const historySelectedIdRef = useRef<string | null>(null);

  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<'view' | 'more' | null>(null);
  const [hintOpen, setHintOpen] = useState(false);
  const [chronicleBanner, setChronicleBanner] = useState<{ text: string; visible: boolean }>({
    text: '',
    visible: false,
  });
  const [replayToast, setReplayToast] = useState<{
    text: string;
    matchId?: string;
    tone: 'ok' | 'warn';
  } | null>(null);
  const replayToastTimerRef = useRef<number | null>(null);

  const [locale, setLocaleState] = useState<Locale>(INITIAL_LOCALE);
  const [config, setConfig] = useState<EngineConfigState>(() => ({
    ...DEFAULT_CONFIG,
    lighting: loadStoredLightingConfig(),
  }));
  const [matches, setMatches] = useState<MatchRecord[]>(() => loadMatchHistory());
  const [mistakeCards, setMistakeCards] = useState<MistakeCard[]>(() => loadMistakeVault());
  const [account, setAccount] = useState<CloudAccountState>(() => getCloudAccountState());
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [openingModalOpen, setOpeningModalOpen] = useState(false);
  const [masterTheaterOpen, setMasterTheaterOpen] = useState(false);
  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [trainingHubOpen, setTrainingHubOpen] = useState(false);
  const [dailyStoreState, setDailyStoreState] = useState<DailyTrainingStorageState>(() =>
    loadDailyTrainingState()
  );
  const [activeDailyEndgame, setActiveDailyEndgame] = useState<{
    task: DailyTrainingTask;
    dateKey: string;
  } | null>(null);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historySelectedId, setHistorySelectedId] = useState<string | null>(null);
  const [historyAutoAnalyze, setHistoryAutoAnalyze] = useState(false);
  const [historyInitialTab, setHistoryInitialTab] = useState<HistoryModalTab>('history');
  const [coachTip, setCoachTip] = useState<CoachTipIndicatorState | null>(() =>
    deriveInitialCoachTip(loadMatchHistory())
  );
  const [coachSyncVersion, setCoachSyncVersion] = useState(0);
  const [hudStreakPill, setHudStreakPill] = useState<{
    type: 'win' | 'loss';
    count: number;
    phase: 'entering' | 'idle' | 'updating' | 'exiting';
    pulseSeq: number;
  } | null>(null);
  const hudStreakTimerRef = useRef<number | null>(null);
  const [exitModalOpen, setExitModalOpen] = useState(false);
  const [wallCameFromHome, setWallCameFromHome] = useState(false);
  const [weeklyMission, setWeeklyMission] = useState<{
    planItemId?: string;
    title: string;
    completed: boolean;
    saving: boolean;
  } | null>(null);
  const [minimapOpen, setMinimapOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('wizard_chess_minimap_open');
      if (saved === '1') return true;
    } catch {
      // ignore
    }
    return false;
  });

  const handleToggleMinimap = useCallback(() => {
    setMinimapOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('wizard_chess_minimap_open', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const isEn = locale === 'en';
  const t = UI_TEXT[locale];

  const handleChangeLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    setStoredLocale(next);
    getEngineApi()?.setLocale?.(next);
    // The switch has to work signed out, but the preference lives on the server. Queue
    // it instead of firing a request that can only fail, and push it on the next login.
    if (getCloudAccountState().authenticated) {
      void updateCloudPreferences({ locale: next }).catch(() => markLocalePending(next));
    } else {
      markLocalePending(next);
    }
  }, []);

  const refreshMatches = useCallback(() => {
    setMatches(loadMatchHistory());
  }, []);

  const bumpCoachSync = useCallback(() => {
    setCoachSyncVersion((v) => v + 1);
  }, []);

  const hydrateFromCloud = useCallback(async () => {
    const payload = await pullCloudDatabase();
    replaceLocalMatchHistory(payload.matches || []);
    replaceLocalUnlockedBadges(payload.badges || []);
    // Always overwrite scoped coach report (including null) so another user's or
    // stale report can never remain visible after login / account switch.
    saveCoachReport(payload.coachReport ?? null, true);
    const nextMatches = loadMatchHistory();
    setMatches(nextMatches);
    setHistorySelectedId(null);
    setCoachTip(deriveInitialCoachTip(nextMatches));
    setCoachSyncVersion((v) => v + 1);
    const vault = await hydrateMistakeVaultFromCloud();
    setMistakeCards(vault.cards);
    getEngineApi()?.refreshExternalProgress?.({ resetLastMatch: true });
  }, []);

  const handleAuthSuccess = useCallback(
    async (mode: 'login' | 'register') => {
      if (bgAnalysisAbortRef.current) {
        bgAnalysisAbortRef.current.abort();
        bgAnalysisAbortRef.current = null;
      }
      autoAnalyzedMatchIdRef.current = null;
      clearChessComSessionCache();

      if (mode === 'register') {
        // Migrate ONLY genuine guest-mode progress (never another account's cache),
        // and only bind a guest Chess.com report if it matches the newly registered Chess.com ID.
        const guestMatches = loadGuestMatchHistory();
        const guestBadges = loadGuestUnlockedBadges();
        const guestReport = loadGuestCoachReport();
        const boundChessCom = (getCloudAccountState().user?.chessComUsername || '')
          .trim()
          .toLowerCase();

        if (guestMatches.length > 0) await pushMatchesToCloud(guestMatches);
        if (guestBadges.length > 0) await pushBadgesToCloud(guestBadges);
        if (
          guestReport &&
          (!boundChessCom || guestReport.username.trim().toLowerCase() === boundChessCom)
        ) {
          await pushCoachReportToCloud(guestReport);
        }
        clearGuestProgress();
        clearGuestCoachReport();
      }
      await hydrateFromCloud();
    },
    [hydrateFromCloud]
  );

  const handleManualSync = useCallback(async () => {
    // Import from chess.com & lichess first: the server copy is what the weekly report
    // and blunder vault scanner read.
    try {
      await syncChessComFromServer();
    } catch {
      // No linked username, or chess.com is unreachable: still sync local records.
    }
    try {
      await syncLichessFromServer();
    } catch {
      // No linked Lichess username, or Lichess is unreachable.
    }

    const localMatches = loadMatchHistory();
    const localBadges = loadUnlockedBadges();
    const localReport = loadSavedCoachReport();
    if (localMatches.length > 0) await pushMatchesToCloud(localMatches);
    if (localBadges.length > 0) await pushBadgesToCloud(localBadges);
    if (localReport) await pushCoachReportToCloud(localReport);
    await hydrateFromCloud();
  }, [hydrateFromCloud]);

  const handleProfileUpdated = useCallback(
    (updated: {
      chessComUsername: string;
      lichessUsername: string;
      coachReportCleared: boolean;
      changedField: 'chesscom' | 'lichess';
    }) => {
      if (updated.coachReportCleared) {
        saveCoachReport(null, true);
      }
      if (updated.changedField === 'chesscom') {
        clearChessComSessionCache();
      }
      setCoachSyncVersion((v) => v + 1);

      // Immediately pull newly bound platform games into the server archive so
      // Weekly AI Reports and the Blunder Vault scanner are ready right away.
      if (updated.changedField === 'chesscom' && updated.chessComUsername.trim().length >= 3) {
        void syncChessComFromServer()
          .then(() => hydrateFromCloud())
          .catch(() => {});
      } else if (updated.changedField === 'lichess' && updated.lichessUsername.trim().length >= 2) {
        void syncLichessFromServer()
          .then(() => hydrateFromCloud())
          .catch(() => {});
      }
    },
    [hydrateFromCloud]
  );

  const handleLoggedOut = useCallback((prevUserId: string | null) => {
    if (bgAnalysisAbortRef.current) {
      bgAnalysisAbortRef.current.abort();
      bgAnalysisAbortRef.current = null;
    }
    autoAnalyzedMatchIdRef.current = null;
    clearUserScopedCache(prevUserId);
    clearChessComSessionCache();
    const guestMatches = loadMatchHistory();
    setMatches(guestMatches);
    setMistakeCards(loadMistakeVault());
    setHistorySelectedId(null);
    setCoachTip(deriveInitialCoachTip(guestMatches));
    setCoachSyncVersion((v) => v + 1);
    getEngineApi()?.refreshExternalProgress?.({ resetLastMatch: true });
  }, []);

  useEffect(() => {
    const unsubAcc = subscribeCloudAccount(setAccount);
    fetchSessionStatus()
      .then((status) => {
        if (status.authenticated) {
          hydrateFromCloud().catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      unsubAcc();
    };
  }, [hydrateFromCloud]);

  useEffect(() => {
    if (!initializedRef.current) {
      initializedRef.current = true;
      initWizardChess();
    }
    const api = getEngineApi();
    let unsub: (() => void) | undefined;
    let lastMatchId: string | null | undefined = undefined;
    if (api?.subscribeConfig) {
      unsub = api.subscribeConfig((snap) => {
        setConfig(snap);
        if (snap.locale && (snap.locale === 'zh' || snap.locale === 'en')) {
          setLocaleState(snap.locale);
        }
        const recId = snap.lastRecordedMatch?.id ?? null;
        if (lastMatchId === undefined || recId !== lastMatchId) {
          lastMatchId = recId;
          setMatches(loadMatchHistory());
        }
      });
    }

    // Consume deep-link launch parameters (e.g. from /report weekly plan items)
    if (typeof window !== 'undefined' && window.location.search) {
      const intent = parseLaunchIntent(window.location.search);
      if (intent) {
        try {
          window.history.replaceState({}, '', window.location.pathname);
        } catch {
          // ignore history restrictions
        }
        if (intent.planItemId || intent.title) {
          setWeeklyMission({
            planItemId: intent.planItemId,
            title: intent.title || (intent.kind === 'drill' ? '3D Endgame Drill' : 'Weekly Training'),
            completed: false,
            saving: false,
          });
        }
        if (intent.kind === 'mistakes') {
          setHistorySelectedId(null);
          setHistoryAutoAnalyze(false);
          setHistoryInitialTab('mistakes');
          setHistoryModalOpen(true);
        } else if (intent.kind === 'profile') {
          setHistorySelectedId(null);
          setHistoryAutoAnalyze(false);
          setHistoryInitialTab('profile');
          setHistoryModalOpen(true);
        } else if (intent.kind === 'history') {
          setHistorySelectedId(null);
          setHistoryAutoAnalyze(false);
          setHistoryInitialTab('history');
          setHistoryModalOpen(true);
        } else if (intent.kind === 'drill' && api) {
          api.setAiElo?.(intent.elo);
          api.loadEndgameDrill?.(intent.drillId || 'lucena');
        } else if (intent.kind === 'vision' && api) {
          api.startOtbVisionDrill?.('mixed');
        } else if (intent.kind === 'match' && api) {
          api.startMatch?.({
            side: 'w',
            elo: intent.elo,
            mode: intent.mode || 'balanced',
            trainingGoal: intent.goal || 'adaptive_mix',
            timeControlId: '10+0',
            themeId: api.getConfig?.()?.activeThemeId || 'classic_marble',
          });
        }
      }
    }

    return () => {
      if (unsub) unsub();
    };
  }, []);

  // Pause background 3D WebGL rendering when full-screen modals cover the canvas
  // so Stockfish review & UI interactions get 100% GPU/CPU headroom.
  useEffect(() => {
    historyModalOpenRef.current = historyModalOpen;
    historySelectedIdRef.current = historySelectedId;
    getEngineApi()?.setRenderPaused?.(Boolean(historyModalOpen || authModalOpen));
  }, [historyModalOpen, historySelectedId, authModalOpen]);

  // Keep Coach Tip synced if matches are hydrated from cloud or cleared
  useEffect(() => {
    setCoachTip((prev) => {
      if (prev && matches.some((m) => m.id === prev.matchId && m.analysis)) {
        return prev;
      }
      return deriveInitialCoachTip(matches);
    });
  }, [matches]);

  // Automatically generate a post-match Stockfish coaching insight in the background
  // on the dedicated eval worker whenever a match finishes, then pulse the Coach Tip HUD indicator.
  useEffect(() => {
    const finished = config.lastRecordedMatch;
    if (!finished || !finished.id || (finished.uciMoves?.length ?? 0) < 2) {
      return;
    }
    if (autoAnalyzedMatchIdRef.current === finished.id) {
      return;
    }
    autoAnalyzedMatchIdRef.current = finished.id;

    if (bgAnalysisAbortRef.current) {
      bgAnalysisAbortRef.current.abort();
      bgAnalysisAbortRef.current = null;
    }

    const matchId = finished.id;
    const expectedUserId = getActiveUserId();
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || getActiveUserId() !== expectedUserId) return;
      const latestRecord = loadMatchHistory().find((m) => m.id === matchId);
      if (!latestRecord || (latestRecord.uciMoves?.length ?? 0) < 2) return;

      if (latestRecord.analysis) {
        const playerAccuracy =
          latestRecord.playerColor === 'w'
            ? latestRecord.analysis.whiteAccuracy
            : latestRecord.analysis.blackAccuracy;
        const viewingNow =
          historyModalOpenRef.current && historySelectedIdRef.current === matchId;
        if (!viewingNow) writeUnseenCoachTipId(matchId);
        setCoachTip({ matchId, playerAccuracy, unseen: !viewingNow });
        return;
      }

      const controller = new AbortController();
      bgAnalysisAbortRef.current = controller;

      analyzeMatchWithStockfish(latestRecord, undefined, {
        useEvalWorker: true,
        depth: 8,
        movetimeMs: 80,
        signal: controller.signal,
      })
        .then((result) => {
          if (cancelled || controller.signal.aborted || getActiveUserId() !== expectedUserId) {
            return;
          }
          const stillExists = loadMatchHistory().some((m) => m.id === matchId);
          if (!stillExists) return;
          updateMatchAnalysis(matchId, result);
          setMatches(loadMatchHistory());
          const harvested = extractMistakeCardsFromMatch({ ...latestRecord, analysis: result });
          if (harvested.length > 0) {
            void addMistakeCards(harvested)
              .then((res) => {
                if (getActiveUserId() === expectedUserId) {
                  setMistakeCards(res.cards);
                }
              })
              .catch(() => {});
          }
          const playerAccuracy =
            latestRecord.playerColor === 'w'
              ? result.whiteAccuracy
              : result.blackAccuracy;
          const viewingNow =
            historyModalOpenRef.current && historySelectedIdRef.current === matchId;
          if (!viewingNow) {
            writeUnseenCoachTipId(matchId);
          }
          setCoachTip({
            matchId,
            playerAccuracy,
            unseen: !viewingNow,
          });
        })
        .catch(() => {
          // Silently ignore aborted or interrupted background analysis
        })
        .finally(() => {
          if (bgAnalysisAbortRef.current === controller) {
            bgAnalysisAbortRef.current = null;
          }
        });
    }, 900);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [config.lastRecordedMatch?.id]);

  useEffect(() => {
    return () => {
      if (bgAnalysisAbortRef.current) {
        bgAnalysisAbortRef.current.abort();
        bgAnalysisAbortRef.current = null;
      }
    };
  }, []);

  // Show calm factual Move Chronicle subtitle for ~3.2s when a new move event arrives
  useEffect(() => {
    const mc = config.moveChronicle;
    if (!mc || !mc.text || config.inHomeScreen || config.viewingTrophyWall) {
      if (!mc) {
        setChronicleBanner((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      }
      return;
    }
    if (mc.seq === lastChronicleSeqRef.current) return;
    lastChronicleSeqRef.current = mc.seq;
    setChronicleBanner({ text: mc.text, visible: true });
    if (chronicleTimerRef.current !== null) {
      window.clearTimeout(chronicleTimerRef.current);
    }
    chronicleTimerRef.current = window.setTimeout(() => {
      setChronicleBanner((prev) => ({ ...prev, visible: false }));
      chronicleTimerRef.current = null;
    }, 3200);
  }, [config.moveChronicle, config.inHomeScreen, config.viewingTrophyWall]);

  useEffect(() => {
    return () => {
      if (chronicleTimerRef.current !== null) {
        window.clearTimeout(chronicleTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileSheetOpen(false);
        setDrawerOpen(false);
        setHistoryModalOpen(false);
        setOpeningModalOpen(false);
        setAuthModalOpen(false);
        setExitModalOpen(false);
        setOpenMenu(null);
        setHintOpen(false);
      }
    };
    const handleResize = () => {
      if (window.innerWidth > 768) {
        setMobileSheetOpen(false);
      }
    };
    const handleDocPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (openMenu && hudRightRef.current && target && !hudRightRef.current.contains(target)) {
        setOpenMenu(null);
      }
      if (hintOpen && hintWrapRef.current && target && !hintWrapRef.current.contains(target)) {
        setHintOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    document.addEventListener('mousedown', handleDocPointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('mousedown', handleDocPointerDown);
    };
  }, [openMenu, hintOpen]);

  const handleRestoreUI = () => {
    const api = getEngineApi();
    if (api?.toggleUI) {
      api.toggleUI(false);
    } else {
      document.body.classList.remove('cinematic-ui-hidden');
    }
  };

  const markCoachTipSeen = useCallback((matchId: string) => {
    if (readUnseenCoachTipId() === matchId) {
      writeUnseenCoachTipId(null);
    }
    setCoachTip((prev) =>
      prev && prev.matchId === matchId && prev.unseen ? { ...prev, unseen: false } : prev
    );
  }, []);

  const handleAnalysisCompleted = useCallback(
    (matchId: string, result: MatchAnalysisResult) => {
      const target = loadMatchHistory().find((m) => m.id === matchId);
      const playerAccuracy =
        target?.playerColor === 'b' ? result.blackAccuracy : result.whiteAccuracy;
      const viewingNow =
        historyModalOpenRef.current && historySelectedIdRef.current === matchId;
      if (!viewingNow) {
        writeUnseenCoachTipId(matchId);
      } else if (readUnseenCoachTipId() === matchId) {
        writeUnseenCoachTipId(null);
      }
      setCoachTip({
        matchId,
        playerAccuracy,
        unseen: !viewingNow,
      });
    },
    []
  );

  const openHistoryModal = (
    matchId: string | null = null,
    autoAnalyze = false,
    initialTab: HistoryModalTab = matchId ? 'analysis' : 'history'
  ) => {
    if (autoAnalyze && bgAnalysisAbortRef.current) {
      bgAnalysisAbortRef.current.abort();
      bgAnalysisAbortRef.current = null;
    }
    if (matchId && initialTab === 'analysis') {
      markCoachTipSeen(matchId);
    }
    refreshMatches();
    setHistorySelectedId(matchId);
    setHistoryAutoAnalyze(autoAnalyze);
    setHistoryInitialTab(initialTab);
    setHistoryModalOpen(true);
  };

  // Automation hook: the E2E suite needs to open the review modal, and the button that
  // used to do it no longer exists. Guarded by the same flag that already skips the home
  // screen during automated runs, so it never ships to a real visitor.
  const openHistoryModalRef = useRef(openHistoryModal);
  openHistoryModalRef.current = openHistoryModal;
  useEffect(() => {
    if (!AUTO_SKIP_HOME) return;
    const scope = window as unknown as { __wizardTest?: Record<string, unknown> };
    scope.__wizardTest = {
      ...scope.__wizardTest,
      openHistory: () => openHistoryModalRef.current(null, false, 'history'),
    };
  }, []);

  const handleOpenCoachTip = () => {
    if (!coachTip) return;
    markCoachTipSeen(coachTip.matchId);
    setOpenMenu(null);
    setMobileSheetOpen(false);
    setDrawerOpen(false);
    getEngineApi()?.dismissEndBanner?.();
    openHistoryModal(coachTip.matchId, false, 'analysis');
  };

  const handleLaunchScheduleDay = (day: TrainingScheduleDay) => {
    const api = getEngineApi();
    setHistoryModalOpen(false);
    setHistoryAutoAnalyze(false);
    setWallCameFromHome(false);
    if (!api) return;
    if (day.launchConfig.kind === 'drill') {
      api.setAiElo?.(day.launchConfig.elo);
      api.loadEndgameDrill?.(day.launchConfig.drillId);
    } else {
      api.startMatch?.({
        side: day.launchConfig.side,
        elo: day.launchConfig.elo,
        mode: day.launchConfig.mode,
        trainingGoal: day.launchConfig.trainingGoal,
        timeControlId: day.launchConfig.timeControlId,
        themeId: config.activeThemeId,
      });
    }
  };

  const handlePracticeFenIn3D = (fen: string, playerColor: 'w' | 'b', aiElo: number) => {
    const api = getEngineApi();
    setHistoryModalOpen(false);
    setHistoryAutoAnalyze(false);
    setDailyModalOpen(false);
    setWallCameFromHome(false);
    if (!api) return;
    if (aiElo) {
      api.setAiElo?.(aiElo);
    }
    api.loadFenPosition?.(fen, playerColor, null);
  };

  // Keep daily training store synced when switching account / logging out
  useEffect(() => {
    setDailyStoreState(loadDailyTrainingState());
  }, [account.user?.id]);

  const todayDateKey = getLocalDateKey();

  const dailyPack = useMemo(() => {
    const coachReport = loadSavedCoachReport();
    const externalRating =
      coachReport && typeof coachReport.stats?.latestRating === 'number'
        ? coachReport.stats.latestRating
        : null;
    const recentSolvedIds = getRecentSolvedTaskIds(dailyStoreState, todayDateKey);
    return buildDailyTrainingPack({
      dateKey: todayDateKey,
      targetCount: dailyStoreState.targetCount,
      currentAiElo: config.aiElo,
      matches,
      mistakes: mistakeCards,
      externalRating,
      recentSolvedIds,
    });
  }, [
    todayDateKey,
    dailyStoreState,
    config.aiElo,
    matches,
    mistakeCards,
    coachSyncVersion,
  ]);

  const dailyCompletedIds = dailyStoreState.byDate[todayDateKey]?.completedIds || [];
  const dailyAllSolvedIds = useMemo(
    () => getAllSolvedTaskIds(dailyStoreState),
    [dailyStoreState]
  );
  const dailyCompletedCount = useMemo(() => {
    const set = new Set(dailyCompletedIds);
    return dailyPack.tasks.filter((task) => set.has(task.id)).length;
  }, [dailyCompletedIds, dailyPack.tasks]);

  const dailyStreakStats = useMemo(
    () => computeDailyStreak(dailyStoreState, todayDateKey),
    [dailyStoreState, todayDateKey]
  );

  const handleDailyTargetCountChange = useCallback((count: 3 | 4 | 5) => {
    setDailyStoreState(setDailyTargetCount(count));
  }, []);

  const handleDailyTaskCompleted = useCallback(
    (task: DailyTrainingTask, usedHint: boolean) => {
      setDailyStoreState(
        markDailyTaskCompleted(task.id, { dateKey: todayDateKey, usedHint })
      );
      if (task.kind === 'mistake' && task.mistakeCardId) {
        void gradeMistakeCard(task.mistakeCardId, usedHint ? 'hard' : 'good')
          .then((res) => setMistakeCards(res.cards))
          .catch(() => {});
      }
    },
    [todayDateKey]
  );

  const handleLaunchDailyEndgameIn3D = useCallback(
    (task: DailyTrainingTask) => {
      const api = getEngineApi();
      setDailyModalOpen(false);
      setDrawerOpen(false);
      setWallCameFromHome(false);
      setActiveDailyEndgame({ task, dateKey: todayDateKey });
      if (!api) return;
      api.setAiElo?.(task.rating);
      api.setTrainingMode?.('endgame');
      api.loadFenPosition?.(task.fen, task.playerSide, task.drillId || null);
    },
    [todayDateKey]
  );

  // Auto-complete a launched daily endgame drill when the player achieves the target outcome
  useEffect(() => {
    if (!activeDailyEndgame || !config.gameOver || !config.gameEndMeta) return;
    const res = config.gameEndMeta.result;
    const goal = activeDailyEndgame.task.endgameGoal || 'win';
    const achieved = goal === 'draw' ? res === 'win' || res === 'draw' : res === 'win';
    if (achieved) {
      setDailyStoreState(
        markDailyTaskCompleted(activeDailyEndgame.task.id, {
          dateKey: activeDailyEndgame.dateKey,
          usedHint: false,
        })
      );
    }
    setActiveDailyEndgame(null);
  }, [activeDailyEndgame, config.gameOver, config.gameEndMeta]);

  const handleSaveSparringMistake = useCallback(
    (prompt: SparringPromptState) => {
      const playerColor: 'w' | 'b' = config.playerColor === 'b' ? 'b' : 'w';
      const phase = prompt.ply <= 14 ? 'opening' : prompt.ply >= 50 ? 'endgame' : 'middlegame';
      const noteText = isEn
        ? prompt.decision.stage2ExplanationEn
        : prompt.decision.stage2ExplanationZh;
      void addMistakeCards([
        {
          source: 'site',
          sourceGameId: `sparring-${Date.now()}`,
          ply: Math.max(1, prompt.ply),
          fen: prompt.fenBefore,
          playerColor,
          playedUci: prompt.decision.playedUci,
          bestUci: prompt.decision.bestUci,
          playedSan: prompt.decision.playedSan,
          bestSan: prompt.decision.bestSan,
          evalBeforeCp: prompt.decision.evalBeforeCp,
          evalAfterCp: prompt.decision.evalAfterCp,
          winLossPct: prompt.decision.winLossPct,
          phase,
          openingName: config.detectedOpening || '',
          aiElo: config.aiElo,
          note: noteText,
        },
      ])
        .then((res) => {
          setMistakeCards(res.cards);
          getEngineApi()?.sparringMarkSavedToVault?.(prompt.ply);
        })
        .catch(() => {});
    },
    [config.playerColor, config.detectedOpening, config.aiElo, isEn]
  );

  const handleLaunchSkillPrescription = (prescription: SkillPrescription) => {
    const api = getEngineApi();
    setHistoryModalOpen(false);
    setHistoryAutoAnalyze(false);
    setWallCameFromHome(false);
    if (!api) return;
    if (prescription.kind === 'drill') {
      api.setAiElo?.(prescription.recommendedElo);
      api.loadEndgameDrill?.(prescription.drillId || 'lucena');
    } else if (prescription.kind === 'match') {
      api.startMatch?.({
        side: 'w',
        elo: prescription.recommendedElo,
        mode: prescription.mode || 'balanced',
        trainingGoal: prescription.goal || 'adaptive_mix',
        timeControlId: config.timeControlId || '10+0',
        themeId: config.activeThemeId,
      });
    }
  };

  const handleSyncBroadcastBoard3D = useCallback(
    (opts: {
      fen: string;
      lastMoveUci: string | null;
      previewArrowUci: string | null;
      orientation: 'w' | 'b';
      resetCamera?: boolean;
    }) => {
      getEngineApi()?.setBroadcastPosition?.(opts);
    },
    []
  );

  const handleCloseMasterTheater = useCallback(() => {
    setMasterTheaterOpen(false);
    getEngineApi()?.exitBroadcastMode?.(wallCameFromHome);
  }, [wallCameFromHome]);

  const handlePracticeBroadcastPosition = useCallback((fen: string, side: 'w' | 'b') => {
    setMasterTheaterOpen(false);
    setWallCameFromHome(false);
    getEngineApi()?.continueBroadcastIntoSparring?.(fen, side);
  }, []);

  const handleCompleteWeeklyMission = useCallback(async () => {
    if (!weeklyMission || weeklyMission.completed || weeklyMission.saving) return;
    if (!weeklyMission.planItemId || !account.authenticated) {
      setWeeklyMission((prev) => (prev ? { ...prev, completed: true } : null));
      return;
    }
    setWeeklyMission((prev) => (prev ? { ...prev, saving: true } : null));
    try {
      await updateWeeklyPlanItemStatus(weeklyMission.planItemId, 'done');
      setWeeklyMission((prev) => (prev ? { ...prev, completed: true, saving: false } : null));
    } catch {
      setWeeklyMission((prev) => (prev ? { ...prev, saving: false } : null));
    }
  }, [weeklyMission, account.authenticated]);

  // Phase 3 closed-loop feedback: automatically check off a launched weekly plan item
  // when the player finishes the launched match/drill or clears 3 OTB vision challenges.
  useEffect(() => {
    if (!weeklyMission || weeklyMission.completed || weeklyMission.saving) return;
    const visionCleared = (config.visionDrill?.solvedCount ?? 0) >= 3;
    const matchFinished = Boolean(config.gameOver && config.moveCount >= 6);
    if (visionCleared || matchFinished) {
      void handleCompleteWeeklyMission();
    }
  }, [
    weeklyMission,
    config.visionDrill?.solvedCount,
    config.gameOver,
    config.moveCount,
    handleCompleteWeeklyMission,
  ]);

  const handleRequestHomeOrResign = () => {
    setMobileSheetOpen(false);
    setOpenMenu(null);
    if (config.gameOver || config.moveCount === 0) {
      getEngineApi()?.abandonToHome?.();
    } else {
      setExitModalOpen(true);
    }
  };

  const activeDrill = config.activeDrillId
    ? ENDGAME_DRILLS.find((d) => d.id === config.activeDrillId)
    : null;

  const activeDrillLabel = activeDrill
    ? isEn
      ? ENDGAME_DRILL_EN[activeDrill.id]?.name || activeDrill.name
      : activeDrill.name
    : null;

  const localizedOpening = localizeOpeningName(config.detectedOpening, locale);

  const newlyUnlockedDefs = (config.lastNewlyUnlockedBadges || [])
    .map((id) => TROPHY_BADGES.find((b) => b.id === id))
    .filter(Boolean);

  const hideInGameHud = config.inHomeScreen || config.viewingTrophyWall || masterTheaterOpen;

  const localizedModeBadge = (() => {
    const modeName = isEn
      ? TRAINING_MODE_EN[config.aiTrainingMode]?.name || config.aiTrainingName
      : config.aiTrainingName;
    const goalName =
      config.aiTrainingGoal && config.aiTrainingGoal !== 'adaptive_mix'
        ? isEn
          ? TRAINING_GOAL_EN[config.aiTrainingGoal]?.name || config.aiTrainingGoalName
          : config.aiTrainingGoalName
        : '';
    return `ELO ${config.aiEloLabel} · ${modeName}${goalName ? ` · ${goalName}` : ''}`;
  })();

  const evalState = config.liveEval || DEFAULT_CONFIG.liveEval;
  const matDiff = config.materialDiff?.whiteAdvantage ?? 0;
  const streakStats = computeStreakStats(matches);

  // Animate #hud-left win/loss streak pill on entrance, count/type update pulse, and exit
  useEffect(() => {
    const activeType =
      (streakStats.currentType === 'win' || streakStats.currentType === 'loss') &&
      streakStats.currentCount >= 2
        ? streakStats.currentType
        : null;
    const activeCount = activeType ? streakStats.currentCount : 0;

    if (hudStreakTimerRef.current !== null) {
      window.clearTimeout(hudStreakTimerRef.current);
      hudStreakTimerRef.current = null;
    }

    if (activeType) {
      setHudStreakPill((prev) => {
        if (!prev || prev.phase === 'exiting') {
          return {
            type: activeType,
            count: activeCount,
            phase: 'entering',
            pulseSeq: (prev?.pulseSeq ?? 0) + 1,
          };
        }
        if (prev.type !== activeType || prev.count !== activeCount) {
          return {
            type: activeType,
            count: activeCount,
            phase: 'updating',
            pulseSeq: prev.pulseSeq + 1,
          };
        }
        return prev;
      });
      hudStreakTimerRef.current = window.setTimeout(() => {
        setHudStreakPill((prev) =>
          prev && (prev.phase === 'entering' || prev.phase === 'updating')
            ? { ...prev, phase: 'idle' }
            : prev
        );
        hudStreakTimerRef.current = null;
      }, 520);
    } else {
      setHudStreakPill((prev) => {
        if (!prev || prev.phase === 'exiting') return prev;
        return { ...prev, phase: 'exiting' };
      });
      hudStreakTimerRef.current = window.setTimeout(() => {
        setHudStreakPill((prev) => (prev?.phase === 'exiting' ? null : prev));
        hudStreakTimerRef.current = null;
      }, 240);
    }

    return () => {
      if (hudStreakTimerRef.current !== null) {
        window.clearTimeout(hudStreakTimerRef.current);
        hudStreakTimerRef.current = null;
      }
    };
  }, [streakStats.currentType, streakStats.currentCount]);
  const evalLabel = formatEvalLabel(evalState, t.evalEqual);
  const evalTone =
    evalState.cpWhite >= 75 ? 'white-lead' : evalState.cpWhite <= -75 ? 'black-lead' : 'even';

  const coachTipTooltip = useMemo(() => {
    if (!coachTip) return '';
    const target = matches.find((m) => m.id === coachTip.matchId);
    const headline =
      target && target.analysis
        ? ensureCoachingReport(target, target.analysis, locale).headlineVerdict
        : '';
    return t.coachTipTooltip(coachTip.playerAccuracy, headline, coachTip.unseen);
  }, [coachTip, matches, locale, t]);

  const hasCoachPlan = useMemo(
    () => Boolean(loadSavedCoachReport()),
    [account.authenticated, account.user?.id, account.user?.chessComUsername, coachSyncVersion]
  );

  const dueMistakeCount = useMemo(() => {
    const now = Date.now();
    return mistakeCards.filter((c) => c.nextReviewAt <= now).length;
  }, [mistakeCards]);

  const isActivePlay = !hideInGameHud && config.moveCount > 0 && !config.gameOver;
  const calmHudActive = isActivePlay && !openMenu && !drawerOpen && !trainingHubOpen;

  const handleSaveCurrentReplay = useCallback(() => {
    setOpenMenu(null);
    setMobileSheetOpen(false);
    const res = getEngineApi()?.saveCurrentGameReplay?.();
    if (replayToastTimerRef.current) {
      window.clearTimeout(replayToastTimerRef.current);
    }
    if (res?.ok && res.record) {
      refreshMatches();
      setReplayToast({
        text: res.alreadySaved ? t.replayAlreadySavedToast : t.replaySavedToast,
        matchId: res.record.id,
        tone: 'ok',
      });
    } else {
      setReplayToast({
        text: t.replayNoMovesToast,
        tone: 'warn',
      });
    }
    replayToastTimerRef.current = window.setTimeout(() => {
      setReplayToast(null);
    }, 6500);
  }, [refreshMatches, t.replayAlreadySavedToast, t.replayNoMovesToast, t.replaySavedToast]);

  const cameraOptions = [
    { id: 'player', label: t.camPlayer, shortLabel: t.camPlayerShort },
    { id: 'top', label: t.camTop, shortLabel: t.camTopShort },
    { id: 'side', label: t.camSide, shortLabel: t.camSideShort },
    { id: 'wide', label: t.camWide, shortLabel: t.camWideShort },
  ] as const;

  const badgeModeOptions: Array<{ id: PieceBadgeMode; label: string }> = [
    { id: 'off', label: t.badgeModeOff },
    { id: 'hover', label: t.badgeModeHover },
    { id: 'always', label: t.badgeModeAlways },
  ];

  const chronicleModeOptions: Array<{ id: ChronicleMode; label: string }> = [
    { id: 'off', label: t.chronicleModeOff },
    { id: 'key', label: t.chronicleModeKey },
    { id: 'all', label: t.chronicleModeAll },
  ];

  return (
    <>
      <div id="loading-overlay">
        <div className="loader-title">{t.loaderTitle}</div>
        <div className="loader-bar-wrap">
          <div className="loader-bar" id="loader-bar"></div>
        </div>
        <div id="loader-text">{t.loaderSub}</div>
      </div>

      <div id="canvas-container"></div>

      {/* Home Screen Overlay over Live 3D Cathedral */}
      {config.inHomeScreen && !masterTheaterOpen && (
        <HomeOverlay
          config={config}
          locale={locale}
          onChangeLocale={handleChangeLocale}
          account={account}
          onOpenAccount={() => setAuthModalOpen(true)}
          matchCount={matches.length}
          dueMistakeCount={dueMistakeCount}
          totalMistakeCount={mistakeCards.length}
          streakStats={streakStats}
          onStartMatch={(opts) => {
            setWallCameFromHome(false);
            getEngineApi()?.startMatch?.(opts);
          }}
          onPreviewPieceSet={(pieceSetId) => getEngineApi()?.setPieceSet?.(pieceSetId)}
          onPreviewTheme={(themeId) => getEngineApi()?.setPieceTheme?.(themeId)}
          onOpenHistory={() => openHistoryModal(null, false, 'history')}
          onOpenMistakes={() => openHistoryModal(null, false, 'mistakes')}
          onOpenChessComCoach={() => openHistoryModal(null, false, 'chesscom')}
          onOpenOpeningTrainer={() => setOpeningModalOpen(true)}
          onOpenMasterTheater={() => {
            setWallCameFromHome(true);
            setMasterTheaterOpen(true);
          }}
          onStartVisionDrill={() => {
            setWallCameFromHome(false);
            getEngineApi()?.startOtbVisionDrill?.('mixed');
          }}
          onEnterTrophyWall={() => {
            setWallCameFromHome(true);
            getEngineApi()?.enterTrophyWallView?.();
          }}
          dailyPack={dailyPack}
          dailyCompletedCount={dailyCompletedCount}
          dailyStreakDays={dailyStreakStats.streakDays}
          onOpenDailyTraining={() => setDailyModalOpen(true)}
        />
      )}

      {/* Cathedral Trophy Wall Gallery HUD */}
      {config.viewingTrophyWall && (
        <>
          <div className="trophy-wall-topbar">
            <div className="trophy-wall-title-group">
              <span className="trophy-wall-heading">{t.trophyHeading}</span>
              <span className="trophy-wall-count">
                {t.trophyUnlockedCount(config.unlockedBadgeIds.length, TROPHY_BADGES.length)}
              </span>
            </div>
            <div className="trophy-wall-actions">
              {!wallCameFromHome && (
                <button
                  type="button"
                  className="hud-btn primary"
                  onClick={() => getEngineApi()?.exitTrophyWallView?.(false)}
                >
                  {t.backToBoard}
                </button>
              )}
              <button
                type="button"
                className="hud-btn"
                onClick={() => {
                  setWallCameFromHome(false);
                  getEngineApi()?.exitTrophyWallView?.(true);
                }}
              >
                {t.backToHome}
              </button>
            </div>
          </div>

          <div className="trophy-wall-legend">
            {TROPHY_BADGES.map((badge) => {
              const unlocked = config.unlockedBadgeIds.includes(badge.id);
              const bTitle = isEn ? BADGE_EN[badge.id]?.title || badge.title : badge.title;
              const bCond = isEn
                ? BADGE_EN[badge.id]?.conditionText || badge.conditionText
                : badge.conditionText;
              return (
                <div key={badge.id} className={`trophy-legend-item ${unlocked ? 'unlocked' : ''}`}>
                  <span
                    className="trophy-legend-dot"
                    style={{ backgroundColor: unlocked ? badge.rimHex : 'rgba(130,136,150,0.4)' }}
                  />
                  <div className="trophy-legend-text">
                    <span className="trophy-legend-name">{bTitle}</span>
                    <span className="trophy-legend-cond">
                      {unlocked ? t.badgeMounted : bCond}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <button
        type="button"
        className="hud-btn mobile-only-restore-ui"
        id="btn-mobile-show-ui"
        onClick={handleRestoreUI}
        title={t.showUi}
      >
        {t.showUi}
      </button>

      {/* Top-Center Visual Focal Stack: Enlarged Dual Clocks + Live Eval Bar & Material Diff + Calm Move Chronicle */}
      <div id="top-center-hud" className={hideInGameHud ? 'hud-suppressed' : ''}>
        <div id="chess-clocks-bar" aria-label="Chess Clocks">
          <div className="chess-clock-box" id="clock-white">
            <span className="chess-clock-side">{t.clockWhite}</span>
            <span className="chess-clock-time" id="clock-white-time">15:00</span>
          </div>
          <div className="chess-clock-box" id="clock-black">
            <span className="chess-clock-side">{t.clockBlack}</span>
            <span className="chess-clock-time" id="clock-black-time">15:00</span>
          </div>
        </div>

        {/* Captured pieces sit directly under the clocks, where the eye already is. */}
        <div className="captured-pill" id="captured-tray" aria-live="polite"></div>

        {!config.tournamentFocusMode && !config.visionDrill?.active && (
          <div className="live-eval-wrap" aria-label={t.evalLabel}>
            <span className={`live-eval-score ${evalTone}`}>{evalLabel}</span>
            <div className="live-eval-bar" role="progressbar" aria-valuenow={evalState.winPctWhite} aria-valuemin={0} aria-valuemax={100}>
              <div
                className="live-eval-white"
                style={{ width: `${evalState.winPctWhite}%` }}
              />
              <span className="live-eval-mid-tick" aria-hidden="true" />
            </div>
            <span
              className={`live-eval-material ${
                matDiff > 0 ? 'white-mat' : matDiff < 0 ? 'black-mat' : ''
              }`}
            >
              {matDiff > 0 ? `♔ +${matDiff}` : matDiff < 0 ? `♚ +${Math.abs(matDiff)}` : '—'}
            </span>
          </div>
        )}

        {chronicleBanner.text && (
          <div
            className={`move-chronicle-pill ${chronicleBanner.visible ? 'visible' : ''}`}
            role="status"
            aria-live="polite"
          >
            {chronicleBanner.text}
          </div>
        )}

        {weeklyMission && !isActivePlay && (
          <div className={`weekly-mission-bar ${weeklyMission.completed ? 'is-done' : ''}`}>
            <span className="weekly-mission-tag">{t.weeklyMissionLabel}</span>
            <span className="weekly-mission-title">{weeklyMission.title}</span>
            {weeklyMission.completed ? (
              <span className="weekly-mission-done-label">{t.weeklyMissionCompleted}</span>
            ) : (
              <button
                type="button"
                className="weekly-mission-btn"
                disabled={weeklyMission.saving}
                onClick={() => void handleCompleteWeeklyMission()}
              >
                {t.weeklyMissionDoneBtn}
              </button>
            )}
            <button
              type="button"
              className="weekly-mission-close"
              onClick={() => setWeeklyMission(null)}
              aria-label={t.close}
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {/* Decluttered Top HUD: Compact Left Status Strip + Right 3-Button Action Bar */}
      <div
        id="hud-top"
        className={`${hideInGameHud ? 'hud-suppressed' : ''} ${
          calmHudActive ? 'in-active-play' : ''
        }`.trim()}
      >
        <div className="hud-group" id="hud-left">
          <div className="status-pill status-pill-clean" id="status-pill">
            <img className="brand-mark brand-mark-inline" src="/logo-mark.svg" alt="" aria-hidden="true" />
            <span className="turn-dot" id="turn-dot"></span>
            <span id="turn-text">{isEn ? 'White to Move' : '白方走棋'}</span>
            <span className="status-sep" aria-hidden="true">·</span>
            <span className="mode-badge mode-badge-quiet" id="mode-badge">
              {localizedModeBadge}
            </span>
          </div>
          {(localizedOpening || activeDrillLabel || (hudStreakPill && !isActivePlay)) && (
            <div className="hud-meta-row">
              {(localizedOpening || activeDrillLabel) && (
                <div className="opening-meta" id="opening-meta">
                  {activeDrillLabel ? `${t.drillPrefix} · ${activeDrillLabel}` : localizedOpening}
                </div>
              )}
              {hudStreakPill && !isActivePlay && (
                <span
                  key={
                    hudStreakPill.phase === 'updating'
                      ? `streak-upd-${hudStreakPill.pulseSeq}`
                      : `streak-${hudStreakPill.type}`
                  }
                  className={`streak-pill ${
                    hudStreakPill.type === 'win' ? 'streak-win' : 'streak-loss'
                  } hud-streak-pill is-${hudStreakPill.phase}`}
                >
                  {hudStreakPill.type === 'win'
                    ? t.winStreakBadge(hudStreakPill.count)
                    : t.lossStreakBadge(hudStreakPill.count)}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="mobile-top-actions">
          {coachTip && !isActivePlay && (
            <button
              type="button"
              className={`hud-btn hud-coach-tip-btn mobile-coach-tip-trigger ${
                coachTip.unseen ? 'has-new-insight' : ''
              }`}
              id="btn-mobile-coach-tip"
              onClick={handleOpenCoachTip}
              title={coachTipTooltip}
              aria-label={coachTip.unseen ? t.coachTipNewAria : t.coachTipViewAria}
            >
              <svg
                className="hud-coach-tip-icon"
                viewBox="0 0 16 16"
                width="13"
                height="13"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M8 1.4L9.55 5.45L13.6 7L9.55 8.55L8 12.6L6.45 8.55L2.4 7L6.45 5.45L8 1.4Z"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinejoin="round"
                />
                <circle cx="13" cy="12.5" r="1.2" fill="currentColor" />
              </svg>
              <span>{t.btnCoachTip}</span>
              {coachTip.unseen && <span className="hud-coach-tip-dot" aria-hidden="true" />}
            </button>
          )}
          <button
            type="button"
            className={`hud-btn mobile-controls-trigger ${mobileSheetOpen ? 'active' : ''}`}
            id="btn-mobile-controls"
            aria-expanded={mobileSheetOpen}
            aria-controls="hud-right"
            onClick={() => setMobileSheetOpen((prev) => !prev)}
          >
            {mobileSheetOpen ? t.close : t.controls}
          </button>
        </div>

        <div
          className={`mobile-sheet-backdrop ${mobileSheetOpen ? 'open' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            setMobileSheetOpen(false);
          }}
          aria-hidden="true"
        ></div>

        <div
          ref={hudRightRef}
          className={`hud-group ${mobileSheetOpen ? 'mobile-sheet-open' : ''}`}
          id="hud-right"
        >
          {/* Mobile Sheet Header */}
          <div
            className="mobile-sheet-handle-wrap"
            onClick={(e) => {
              e.stopPropagation();
              setMobileSheetOpen(false);
            }}
            aria-hidden="true"
          >
            <div className="mobile-sheet-handle"></div>
          </div>

          <div className="mobile-sheet-header">
            <span className="mobile-sheet-title">{t.controls}</span>
            <button
              type="button"
              className="mobile-sheet-close"
              id="btn-mobile-sheet-close"
              onClick={(e) => {
                e.stopPropagation();
                setMobileSheetOpen(false);
              }}
              aria-label={t.close}
            >
              {t.close} ✕
            </button>
          </div>

          {/* DESKTOP 3-BUTTON COMPACT ACTION BAR */}
          <div className="desktop-action-bar">
            {coachTip && !isActivePlay && (
              <button
                type="button"
                className={`hud-btn hud-coach-tip-btn ${
                  coachTip.unseen ? 'has-new-insight' : ''
                }`}
                id="btn-hud-coach-tip"
                onClick={handleOpenCoachTip}
                title={coachTipTooltip}
                aria-label={coachTip.unseen ? t.coachTipNewAria : t.coachTipViewAria}
              >
                <svg
                  className="hud-coach-tip-icon"
                  viewBox="0 0 16 16"
                  width="14"
                  height="14"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M8 1.4L9.55 5.45L13.6 7L9.55 8.55L8 12.6L6.45 8.55L2.4 7L6.45 5.45L8 1.4Z"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinejoin="round"
                  />
                  <circle cx="13" cy="12.5" r="1.2" fill="currentColor" />
                </svg>
                <span>{t.btnCoachTip}</span>
                {coachTip.unseen && <span className="hud-coach-tip-dot" aria-hidden="true" />}
              </button>
            )}

            {/* 1. AI Sanctum Drawer */}
            <button
              type="button"
              className={`hud-btn primary ${drawerOpen ? 'active' : ''}`}
              id="btn-open-sanctum"
              onClick={() => {
                setOpenMenu(null);
                setTrainingHubOpen(false);
                setDrawerOpen((prev) => !prev);
              }}
            >
              {t.btnSanctum}
            </button>

            {/* 2. Unified More ▾ Menu (Match Actions, Training Hub, Camera, Lighting, Display & Utilities) */}
            <div className="hud-dropdown-wrap">
              <button
                type="button"
                id="btn-hud-more"
                className={`hud-btn ${openMenu === 'more' ? 'active' : ''}`}
                aria-expanded={openMenu === 'more'}
                onClick={() => setOpenMenu((prev) => (prev === 'more' ? null : 'more'))}
              >
                {t.btnMoreMenu} ▾
              </button>
              {openMenu === 'more' && (
                <div className="hud-dropdown-menu hud-dropdown-menu-unified" role="menu">
                  {/* Match Quick Actions (2x2 compact grid) */}
                  <div className="hud-dropdown-section-title">{t.secGameActions}</div>
                  <div className="hud-dropdown-grid-2">
                    <button
                      type="button"
                      role="menuitem"
                      className="hud-dropdown-grid-btn"
                      onClick={() => {
                        getEngineApi()?.toggleSide?.();
                        setOpenMenu(null);
                      }}
                    >
                      {config.playerColor === 'w' ? t.btnSwitchShortBlack : t.btnSwitchShortWhite}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="hud-dropdown-grid-btn"
                      onClick={() => {
                        getEngineApi()?.triggerAIMoveNow?.();
                        setOpenMenu(null);
                      }}
                    >
                      {t.btnAiMove}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      id="btn-hud-save-replay"
                      className="hud-dropdown-grid-btn"
                      onClick={handleSaveCurrentReplay}
                    >
                      {t.btnSaveReplay}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="hud-dropdown-grid-btn"
                      onClick={() => {
                        getEngineApi()?.resetChessBoard?.(true, false);
                        setOpenMenu(null);
                      }}
                    >
                      {t.btnNewGame}
                    </button>
                  </div>

                  <div className="hud-dropdown-divider" />

                  {/* Training, Sparring & Account */}
                  <button
                    type="button"
                    role="menuitem"
                    id="btn-hud-training-hub"
                    className={`hud-dropdown-item ${trainingHubOpen ? 'active' : ''}`}
                    onClick={() => {
                      setOpenMenu(null);
                      setDrawerOpen(false);
                      setTrainingHubOpen(true);
                    }}
                  >
                    <span>{t.btnTrainingHub}</span>
                    <span className="hud-item-sub">
                      {dailyCompletedCount}/{dailyPack.tasks.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`hud-dropdown-item ${config.sparring?.enabled ? 'active' : ''}`}
                    onClick={() => {
                      getEngineApi()?.setSparringMode?.(!config.sparring?.enabled);
                      setOpenMenu(null);
                    }}
                  >
                    <span>{t.sparringModeLabel}</span>
                    {config.sparring?.enabled && <span className="hud-check">✓</span>}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="hud-dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      setAuthModalOpen(true);
                    }}
                  >
                    <span>
                      {account.authenticated && account.user
                        ? account.user.username
                        : t.authBtnMenu}
                    </span>
                    <span className="hud-item-meta">
                      {account.authenticated ? 'D1' : t.authBtnLogin}
                    </span>
                  </button>

                  <div className="hud-dropdown-divider" />

                  {/* Camera Presets (4-up compact row + Lock / Reset micro-actions) */}
                  <div className="hud-dropdown-section-row">
                    <span className="hud-dropdown-section-title">{t.secCameraViews}</span>
                    <div className="hud-dropdown-micro-actions">
                      <button
                        type="button"
                        className={`hud-micro-btn ${config.lockGlobalView ? 'active' : ''}`}
                        title={t.camLockGlobal}
                        onClick={() => getEngineApi()?.setLockGlobalView?.(!config.lockGlobalView)}
                      >
                        {t.camLockShort}
                      </button>
                      <button
                        type="button"
                        className="hud-micro-btn"
                        title={t.camResetView}
                        onClick={() => {
                          getEngineApi()?.resetCameraView?.();
                          setOpenMenu(null);
                        }}
                      >
                        {t.camResetShort}
                      </button>
                    </div>
                  </div>
                  <div className="hud-dropdown-seg hud-dropdown-seg-4">
                    {cameraOptions.map((cam) => (
                      <button
                        key={cam.id}
                        type="button"
                        className={`hud-dropdown-seg-btn ${
                          config.activeCameraPreset === cam.id ? 'active' : ''
                        }`}
                        title={cam.label}
                        onClick={() => {
                          getEngineApi()?.setCameraPreset?.(cam.id);
                          setOpenMenu(null);
                        }}
                      >
                        {cam.shortLabel}
                      </button>
                    ))}
                  </div>

                  {/* Lighting Moods (2x2 segmented grid) */}
                  <div className="hud-dropdown-section-title">{t.lightingPresetLabel}</div>
                  <div className="hud-dropdown-seg hud-dropdown-seg-2x2" id="hud-lighting-quick-presets">
                    {LIGHTING_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`hud-dropdown-seg-btn ${
                          (config.lighting?.preset || 'cathedral') === preset.id ? 'active' : ''
                        }`}
                        onClick={() => getEngineApi()?.setLightingPreset?.(preset.id)}
                      >
                        {isEn ? preset.labelEn : preset.labelZh}
                      </button>
                    ))}
                  </div>

                  {/* 2D Minimap + Piece Badges + Chronicle */}
                  <div className="hud-dropdown-divider" />
                  <button
                    type="button"
                    role="menuitem"
                    id="btn-hud-minimap-toggle"
                    className={`hud-dropdown-item ${minimapOpen ? 'active' : ''}`}
                    onClick={() => handleToggleMinimap()}
                  >
                    <span>{t.minimapToggleLabel}</span>
                    {minimapOpen && <span className="hud-check">✓</span>}
                  </button>

                  <div className="hud-dropdown-section-title">{t.badgeMenuTitle}</div>
                  <div className="hud-dropdown-seg">
                    {badgeModeOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`hud-dropdown-seg-btn ${
                          config.pieceBadgeMode === opt.id ? 'active' : ''
                        }`}
                        onClick={() => getEngineApi()?.setPieceBadgeMode?.(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className="hud-dropdown-section-title">{t.chronicleMenuTitle}</div>
                  <div className="hud-dropdown-seg">
                    {chronicleModeOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`hud-dropdown-seg-btn ${
                          config.chronicleMode === opt.id ? 'active' : ''
                        }`}
                        onClick={() => getEngineApi()?.setChronicleMode?.(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Compact Utility Strip: Audio | Lang | Focus Mode */}
                  <div className="hud-dropdown-divider" />
                  <div className="hud-dropdown-seg">
                    <button
                      type="button"
                      className={`hud-dropdown-seg-btn ${config.audioEnabled ? 'active' : ''}`}
                      onClick={() => getEngineApi()?.setAudioEnabled?.(!config.audioEnabled)}
                    >
                      {config.audioEnabled ? t.btnAudioShortOn : t.btnAudioShortOff}
                    </button>
                    <button
                      type="button"
                      className="hud-dropdown-seg-btn"
                      onClick={() => handleChangeLocale(isEn ? 'zh' : 'en')}
                    >
                      {isEn ? '中文' : 'EN'}
                    </button>
                    <button
                      type="button"
                      className="hud-dropdown-seg-btn"
                      title={t.hideUi}
                      onClick={() => {
                        setOpenMenu(null);
                        getEngineApi()?.toggleUI?.();
                      }}
                    >
                      {t.btnHideUiShort} [H]
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 3. Subtle Exit / Resign Button */}
            <button
              type="button"
              className="hud-btn hud-btn-exit"
              id="btn-resign-home"
              onClick={handleRequestHomeOrResign}
            >
              {t.btnExitCompact}
            </button>
          </div>

          {/* COMPACT MOBILE BOTTOM SHEET CONTROLS (<= 768px only) */}
          <div className="mobile-sheet-section-label">{t.secAiSanctum}</div>
          <button
            type="button"
            className="hud-btn primary mobile-only-sheet-btn"
            onClick={() => {
              setMobileSheetOpen(false);
              setDrawerOpen(true);
            }}
          >
            {t.btnSanctum}
          </button>
          <button
            type="button"
            id="btn-mobile-training-hub"
            className="hud-btn mobile-only-sheet-btn"
            onClick={() => {
              setMobileSheetOpen(false);
              setTrainingHubOpen(true);
            }}
          >
            {t.btnTrainingHub} ({dailyCompletedCount}/{dailyPack.tasks.length})
          </button>

          <div className="mobile-sheet-section-label">{t.secGameActions}</div>
          <button
            type="button"
            className="hud-btn mobile-only-sheet-btn"
            onClick={() => {
              setMobileSheetOpen(false);
              getEngineApi()?.toggleSide?.();
            }}
          >
            {config.playerColor === 'w' ? t.btnSwitchShortBlack : t.btnSwitchShortWhite}
          </button>
          <button
            type="button"
            className="hud-btn mobile-only-sheet-btn"
            onClick={() => {
              setMobileSheetOpen(false);
              getEngineApi()?.triggerAIMoveNow?.();
            }}
          >
            {t.btnAiMove}
          </button>
          <button
            type="button"
            id="btn-mobile-save-replay"
            className="hud-btn mobile-only-sheet-btn"
            onClick={handleSaveCurrentReplay}
          >
            {t.btnSaveReplay}
          </button>
          <button
            type="button"
            className="hud-btn mobile-only-sheet-btn"
            onClick={() => {
              setMobileSheetOpen(false);
              getEngineApi()?.resetChessBoard?.(true, false);
            }}
          >
            {t.btnNewGame}
          </button>

          <div className="mobile-sheet-section-label">
            <span>{t.secCameraViews}</span>
            <span className="mobile-sheet-section-sub">{t.secCameraSub}</span>
          </div>
          <div className="mobile-sheet-seg-row mobile-sheet-seg-4">
            {cameraOptions.map((cam) => (
              <button
                key={cam.id}
                type="button"
                className={`mobile-sheet-seg-btn ${
                  config.activeCameraPreset === cam.id ? 'active' : ''
                }`}
                onClick={() => {
                  getEngineApi()?.setCameraPreset?.(cam.id);
                  setMobileSheetOpen(false);
                }}
              >
                {cam.shortLabel}
              </button>
            ))}
          </div>

          <div className="mobile-sheet-section-label">{t.lightingPresetLabel}</div>
          <div className="mobile-sheet-seg-row mobile-sheet-seg-4">
            {LIGHTING_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`mobile-sheet-seg-btn ${
                  (config.lighting?.preset || 'cathedral') === preset.id ? 'active' : ''
                }`}
                onClick={() => getEngineApi()?.setLightingPreset?.(preset.id)}
              >
                {isEn ? preset.labelEn : preset.labelZh}
              </button>
            ))}
          </div>

          <div className="mobile-sheet-section-label">{t.secDisplay}</div>
          <div className="mobile-sheet-seg-row mobile-sheet-seg-4">
            <button
              type="button"
              className={`mobile-sheet-seg-btn ${minimapOpen ? 'active' : ''}`}
              onClick={() => {
                handleToggleMinimap();
                setMobileSheetOpen(false);
              }}
            >
              2D
            </button>
            <button
              type="button"
              className={`mobile-sheet-seg-btn ${config.audioEnabled ? 'active' : ''}`}
              onClick={() => getEngineApi()?.setAudioEnabled?.(!config.audioEnabled)}
            >
              {config.audioEnabled ? t.btnAudioShortOn : t.btnAudioShortOff}
            </button>
            <button
              type="button"
              className="mobile-sheet-seg-btn"
              onClick={() => handleChangeLocale(isEn ? 'zh' : 'en')}
            >
              {isEn ? '中文' : 'EN'}
            </button>
            <button
              type="button"
              className="mobile-sheet-seg-btn"
              onClick={() => {
                setMobileSheetOpen(false);
                getEngineApi()?.toggleUI?.();
              }}
            >
              {t.btnHideUiShort}
            </button>
          </div>

          <button
            type="button"
            className="hud-btn mobile-only-sheet-btn"
            onClick={() => {
              setMobileSheetOpen(false);
              setAuthModalOpen(true);
            }}
          >
            {account.authenticated && account.user
              ? `${account.user.username} (D1)`
              : t.authBtnLogin}
          </button>
          <button
            type="button"
            className="hud-btn danger mobile-only-sheet-btn"
            onClick={handleRequestHomeOrResign}
          >
            {t.btnResignHome}
          </button>
        </div>
      </div>

      <SanctumDrawer
        open={drawerOpen}
        locale={locale}
        config={config}
        onClose={() => setDrawerOpen(false)}
        onSelectElo={(elo) => getEngineApi()?.setAiElo?.(elo)}
        onSelectMode={(mode) => getEngineApi()?.setTrainingMode?.(mode)}
        onSelectTrainingGoal={(goal) => getEngineApi()?.setTrainingGoal?.(goal)}
        onSelectTimeControl={(tcId) => getEngineApi()?.setTimeControl?.(tcId)}
        onLoadDrill={(drillId) => getEngineApi()?.loadEndgameDrill?.(drillId)}
        onResetStandard={() => getEngineApi()?.resetChessBoard?.(true, false)}
        onSelectPieceSet={(pieceSetId) => getEngineApi()?.setPieceSet?.(pieceSetId)}
        onSelectTheme={(themeId) => getEngineApi()?.setPieceTheme?.(themeId)}
        onSelectGraphicsQuality={(mode) => getEngineApi()?.setGraphicsQuality?.(mode)}
        onSelectLightingPreset={(preset) => getEngineApi()?.setLightingPreset?.(preset)}
        onUpdateLighting={(partial) => getEngineApi()?.setLightingConfig?.(partial)}
        onResetLighting={() => getEngineApi()?.resetLightingConfig?.()}
        onToggleAudio={(enabled) => getEngineApi()?.setAudioEnabled?.(enabled)}
        onToggleAmbience={(enabled) => getEngineApi()?.setAudioAmbienceEnabled?.(enabled)}
        onChangeVolume={(vol) => getEngineApi()?.setAudioVolume?.(vol)}
        onToggleVfx={(enabled) => getEngineApi()?.setVfxEnabled?.(enabled)}
        onSelectBadgeMode={(mode) => getEngineApi()?.setPieceBadgeMode?.(mode)}
        onSelectChronicleMode={(mode) => getEngineApi()?.setChronicleMode?.(mode)}
        onToggleTournamentFocus={(enabled) => getEngineApi()?.setTournamentFocusMode?.(enabled)}
        onToggleDeliberateMode={(enabled) => getEngineApi()?.setDeliberateMode?.(enabled)}
        onStartVisionDrill={() => getEngineApi()?.startOtbVisionDrill?.('mixed')}
        onToggleSparringMode={(enabled) => getEngineApi()?.setSparringMode?.(enabled)}
        onSelectSparringStrictness={(level) => getEngineApi()?.setSparringStrictness?.(level)}
        onSelectSparringIntervention={(mode) => getEngineApi()?.setSparringIntervention?.(mode)}
        onSelectSparringThreatTiming={(timing) => getEngineApi()?.setSparringThreatTiming?.(timing)}
        onToggleSparringShowLiveDots={(enabled) => getEngineApi()?.setSparringShowLiveDots?.(enabled)}
        onToggleSparringThreatRadar={(enabled) => getEngineApi()?.setSparringThreatRadar?.(enabled)}
        onOpenOpeningTrainer={() => {
          setDrawerOpen(false);
          setOpeningModalOpen(true);
        }}
        onOpenMasterTheater={() => {
          setDrawerOpen(false);
          setWallCameFromHome(false);
          setMasterTheaterOpen(true);
        }}
      />

      <Suspense fallback={null}>
        {historyModalOpen && (
          <HistoryAnalysisModal
            open={historyModalOpen}
            locale={locale}
            account={account}
            coachSyncVersion={coachSyncVersion}
            matches={matches}
            mistakeCards={mistakeCards}
            initialSelectedMatchId={historySelectedId}
            initialTab={historyInitialTab}
            autoAnalyze={historyAutoAnalyze}
            onClose={() => {
              setHistoryModalOpen(false);
              setHistoryAutoAnalyze(false);
            }}
            onMatchesChanged={refreshMatches}
            onMistakeCardsChanged={setMistakeCards}
            onOpenAccount={() => {
              setHistoryModalOpen(false);
              setAuthModalOpen(true);
            }}
            onCoachReportChanged={bumpCoachSync}
            onAnalysisCompleted={handleAnalysisCompleted}
            onViewMatchAnalysis={markCoachTipSeen}
            onClearHistory={() => {
              if (bgAnalysisAbortRef.current) {
                bgAnalysisAbortRef.current.abort();
                bgAnalysisAbortRef.current = null;
              }
              writeUnseenCoachTipId(null);
              setCoachTip(null);
              getEngineApi()?.clearAllMatchHistory?.();
              refreshMatches();
            }}
            onLaunchScheduleDay={handleLaunchScheduleDay}
            onLaunchSkillPrescription={handleLaunchSkillPrescription}
            onPracticeFenIn3D={handlePracticeFenIn3D}
            onApplyCoachAction={(actionType, payload) => {
              const api = getEngineApi();
              if (!api) return;
              if (actionType === 'set_goal') {
                api.setTrainingGoal?.(payload as TrainingGoalId);
                setDrawerOpen(true);
              } else if (actionType === 'set_mode') {
                api.setTrainingMode?.(payload as TrainingModeId);
                setDrawerOpen(true);
              } else if (actionType === 'step_elo') {
                api.setAiElo?.(Number(payload));
                setDrawerOpen(true);
              }
            }}
          />
        )}

        {authModalOpen && (
          <AuthAccountModal
            open={authModalOpen}
            locale={locale}
            account={account}
            matchCount={matches.length}
            badgeCount={config.unlockedBadgeIds.length}
            hasCoachPlan={hasCoachPlan}
            onClose={() => setAuthModalOpen(false)}
            onAuthSuccess={handleAuthSuccess}
            onManualSync={handleManualSync}
            onProfileUpdated={handleProfileUpdated}
            onLoggedOut={handleLoggedOut}
          />
        )}

        {openingModalOpen && (
          <OpeningTrainerModal
            open={openingModalOpen}
            locale={locale}
            onClose={() => setOpeningModalOpen(false)}
            onStartCourse={(courseId, blindMode) => {
              setOpeningModalOpen(false);
              setDrawerOpen(false);
              setWallCameFromHome(false);
              getEngineApi()?.startOpeningCourse?.(courseId, { blindMode });
            }}
          />
        )}

        {masterTheaterOpen && (
          <MasterTheaterOverlay
            open={masterTheaterOpen}
            locale={locale}
            onSyncBoard3D={handleSyncBroadcastBoard3D}
            onClose={handleCloseMasterTheater}
            onPracticePosition={handlePracticeBroadcastPosition}
          />
        )}

        {dailyModalOpen && (
          <DailyTrainingModal
            open={dailyModalOpen}
            locale={locale}
            pack={dailyPack}
            completedIds={dailyCompletedIds}
            allSolvedIds={dailyAllSolvedIds}
            streakDays={dailyStreakStats.streakDays}
            onClose={() => setDailyModalOpen(false)}
            onChangeTargetCount={handleDailyTargetCountChange}
            onTaskCompleted={handleDailyTaskCompleted}
            onLaunchEndgameIn3D={handleLaunchDailyEndgameIn3D}
            onPlayOutIn3D={handlePracticeFenIn3D}
          />
        )}

        {trainingHubOpen && (
          <TrainingHubModal
            open={trainingHubOpen}
            locale={locale}
            dailyPack={dailyPack}
            dailyCompletedCount={dailyCompletedCount}
            dailyStreakDays={dailyStreakStats.streakDays}
            dueMistakeCount={dueMistakeCount}
            totalMistakeCount={mistakeCards.length}
            matchCount={matches.length}
            unlockedBadgeCount={config.unlockedBadgeIds.length}
            onClose={() => setTrainingHubOpen(false)}
            onOpenDailyTraining={() => {
              setTrainingHubOpen(false);
              setDailyModalOpen(true);
            }}
            onOpenOpeningTrainer={() => {
              setTrainingHubOpen(false);
              setOpeningModalOpen(true);
            }}
            onOpenMistakes={() => {
              setTrainingHubOpen(false);
              openHistoryModal(null, false, 'mistakes');
            }}
            onStartVisionDrill={() => {
              setTrainingHubOpen(false);
              setWallCameFromHome(false);
              getEngineApi()?.startOtbVisionDrill?.('mixed');
            }}
            onOpenMasterTheater={() => {
              setTrainingHubOpen(false);
              setWallCameFromHome(false);
              setMasterTheaterOpen(true);
            }}
            onOpenHistory={() => {
              setTrainingHubOpen(false);
              openHistoryModal(null, false, 'history');
            }}
            onOpenChessComCoach={() => {
              setTrainingHubOpen(false);
              openHistoryModal(null, false, 'chesscom');
            }}
            onEnterTrophyWall={() => {
              setTrainingHubOpen(false);
              setWallCameFromHome(false);
              getEngineApi()?.enterTrophyWallView?.();
            }}
          />
        )}
      </Suspense>

      {replayToast && (
        <div
          id="replay-save-toast"
          className={`replay-save-toast tone-${replayToast.tone}`}
          role="status"
          aria-live="polite"
        >
          <span>{replayToast.text}</span>
          {replayToast.matchId && (
            <button
              type="button"
              id="btn-toast-open-replay"
              className="replay-toast-action"
              onClick={() => {
                const id = replayToast.matchId!;
                setReplayToast(null);
                openHistoryModal(id, false, 'analysis');
              }}
            >
              {t.openReplayReview}
            </button>
          )}
        </div>
      )}

      {/* Mid-Game Resign / Abandon-to-Home Confirmation Modal */}
      {exitModalOpen && (
        <div className="modal-backdrop open" onClick={() => setExitModalOpen(false)}>
          <div
            className="exit-confirm-modal"
            role="dialog"
            aria-label={t.exitTitle}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="exit-modal-title">{t.exitTitle}</h3>
            <p className="exit-modal-desc">{t.exitDesc}</p>
            <div className="exit-modal-actions">
              <button
                type="button"
                className="hud-btn danger"
                onClick={() => {
                  setExitModalOpen(false);
                  getEngineApi()?.resignCurrentMatch?.();
                }}
              >
                {t.exitResignSave}
              </button>
              <button
                type="button"
                className="hud-btn"
                onClick={() => {
                  setExitModalOpen(false);
                  getEngineApi()?.abandonToHome?.();
                }}
              >
                {t.exitAbandonHome}
              </button>
              <button
                type="button"
                className="hud-btn primary"
                onClick={() => setExitModalOpen(false)}
              >
                {t.exitContinue}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hold-Space Overhead Peek Indicator & Hover Piece Name Pill (DOM-driven for zero churn) */}
      <div id="space-peek-indicator" role="status" aria-live="polite">
        {t.spacePeekNotice}
      </div>
      <div id="piece-hover-tip" aria-hidden="true"></div>

      {/* Collapsible & Draggable Interactive 2D Tactical Minimap */}
      {!hideInGameHud && (
        <BoardMinimap
          visible={minimapOpen}
          locale={locale}
          playerColor={config.playerColor}
          board={config.boardMinimap || EMPTY_MINIMAP}
          hideMoveHints={Boolean(config.tournamentFocusMode || config.visionDrill?.active)}
          onSquareClick={(r, c) => getEngineApi()?.handleBoardSquareClick?.(r, c)}
          onToggleOpen={handleToggleMinimap}
        />
      )}

      {/* OTB 3D Deliberate Threat Check & Blind-Spot Vision Drill Dock */}
      {!hideInGameHud && (
        <OtbVisionOverlay
          locale={locale}
          deliberateCandidate={config.deliberateCandidate ?? null}
          visionDrill={config.visionDrill}
          onConfirmDeliberate={() => getEngineApi()?.confirmDeliberateMove?.()}
          onCancelDeliberate={() => getEngineApi()?.cancelDeliberateMove?.()}
          onStartVisionCategory={(cat) => getEngineApi()?.startOtbVisionDrill?.(cat)}
          onNextVision={() => getEngineApi()?.nextOtbVisionChallenge?.()}
          onRevealVision={() => getEngineApi()?.revealOtbVisionTargets?.()}
          onStopVision={() => getEngineApi()?.stopOtbVisionDrill?.()}
        />
      )}

      {/* Phase 4A: Live Guided Sparring Coach & Classic Opening Trainer Dock */}
      {!hideInGameHud && (
        <SparringCoachOverlay
          locale={locale}
          userElo={config.aiElo}
          playerColor={config.playerColor}
          sparring={config.sparring}
          openingCourse={config.openingCourse}
          onRetryMove={() => getEngineApi()?.sparringRetryMove?.()}
          onRevealBest={() => getEngineApi()?.sparringRevealBest?.()}
          onAcceptBest={() => getEngineApi()?.sparringAcceptBest?.()}
          onKeepMove={() => getEngineApi()?.sparringKeepMove?.()}
          onDemoRefutation={() => getEngineApi()?.sparringDemoRefutation?.()}
          onToggleThreatArrow={() => getEngineApi()?.sparringToggleThreatArrow?.()}
          onDismissThreat={() => getEngineApi()?.sparringDismissThreat?.()}
          onStepBack={() => getEngineApi()?.sparringStepBack?.()}
          onStepForward={() => getEngineApi()?.sparringStepForward?.()}
          onStepToPly={(ply) => getEngineApi()?.sparringStepToPly?.(ply)}
          onExitReview={() => getEngineApi()?.sparringExitReview?.()}
          onRetryFromReview={() => getEngineApi()?.sparringRetryFromReview?.()}
          onRevealLiveHint={() => getEngineApi()?.sparringRevealLiveHint?.()}
          onSelectIntervention={(mode) => getEngineApi()?.setSparringIntervention?.(mode)}
          onSelectThreatTiming={(timing) => getEngineApi()?.setSparringThreatTiming?.(timing)}
          onToggleShowLiveDots={(enabled) => getEngineApi()?.setSparringShowLiveDots?.(enabled)}
          onSelectStrictness={(level) => getEngineApi()?.setSparringStrictness?.(level)}
          onSaveToMistakeVault={handleSaveSparringMistake}
          onRevealOpeningHint={() => getEngineApi()?.revealOpeningHint?.()}
          onToggleOpeningBlind={() => getEngineApi()?.toggleOpeningBlindMode?.()}
          onReplayOpeningCourse={(courseId, blindMode) =>
            getEngineApi()?.startOpeningCourse?.(courseId, { blindMode })
          }
          onContinueOpeningIntoSparring={() => getEngineApi()?.continueOpeningIntoSparring?.()}
          onStopOpeningCourse={() => getEngineApi()?.stopOpeningCourse?.()}
        />
      )}

      {/* Minimal Bottom HUD: Quiet Shortcut Hint Icon */}
      <div
        id="hud-bottom"
        className={`${hideInGameHud ? 'hud-suppressed' : ''} ${
          calmHudActive && !hintOpen ? 'in-active-play' : ''
        }`.trim()}
      >
        <div className="controls-hint-wrap" ref={hintWrapRef}>
          {hintOpen && (
            <div className="controls-hint-popover" role="tooltip">
              <strong>{t.controlsHintTitle}</strong> {t.controlsHintBody}
            </div>
          )}
          <button
            type="button"
            className={`controls-hint-toggle ${hintOpen ? 'active' : ''}`}
            onClick={() => setHintOpen((prev) => !prev)}
            aria-expanded={hintOpen}
            aria-label={t.controlsHintToggle}
            title={t.controlsHintToggle}
          >
            ⌨
          </button>
        </div>
      </div>

      <div id="checkmate-overlay" role="status" aria-live="polite">
        <div className="checkmate-banner">
          <div className="checkmate-ornament">{t.ornament}</div>
          <div className="checkmate-crown" id="checkmate-crown">♔</div>
          <div className="checkmate-title" id="checkmate-title">
            {isEn ? 'Checkmate' : '将杀'}
          </div>
          <div className="checkmate-rule"></div>
          <div className="checkmate-subtitle" id="checkmate-subtitle">
            {isEn ? 'White Triumphs · The Black King Has Fallen' : '白方获胜 · 黑王已陨落'}
          </div>

          {newlyUnlockedDefs.length > 0 && (
            <div className="checkmate-badge-toast">
              <div className="checkmate-badge-head">
                {t.newBadgeToast}
                {newlyUnlockedDefs
                  .map((b) => (isEn ? BADGE_EN[b!.id]?.title || b!.title : b!.title))
                  .join(' · ')}
              </div>
              <button
                type="button"
                className="checkmate-badge-link"
                onClick={() => {
                  setWallCameFromHome(false);
                  getEngineApi()?.enterTrophyWallView?.();
                }}
              >
                {t.viewTrophyWall}
              </button>
            </div>
          )}

          <div className="checkmate-actions">
            {config.lastRecordedMatch && (
              <>
                <button
                  type="button"
                  className="checkmate-btn"
                  onClick={() => {
                    getEngineApi()?.dismissEndBanner?.();
                    openHistoryModal(config.lastRecordedMatch!.id, true);
                  }}
                >
                  {t.reviewMyMoves}
                </button>
                <button
                  type="button"
                  id="btn-checkmate-save-pgn"
                  className="checkmate-btn secondary"
                  onClick={() => {
                    const m = config.lastRecordedMatch!;
                    triggerTextDownload(
                      buildReplayFilename(m, 'pgn'),
                      buildPgnFromMatch(m),
                      'application/x-chess-pgn;charset=utf-8'
                    );
                  }}
                >
                  {t.exportReplayPgn}
                </button>
              </>
            )}
            <button
              className="checkmate-btn"
              id="btn-checkmate-replay"
              style={{
                display:
                  !config.gameEndMeta || config.gameEndMeta.termination === 'checkmate'
                    ? 'inline-flex'
                    : 'none',
              }}
            >
              {t.replayFall}
            </button>
            <button className="checkmate-btn" id="btn-checkmate-newgame">
              {t.playAgain}
            </button>
            <button
              type="button"
              className="checkmate-btn secondary"
              onClick={() => getEngineApi()?.abandonToHome?.()}
            >
              {t.backToHome}
            </button>
            <button className="checkmate-btn secondary" id="btn-checkmate-dismiss">
              {t.close}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
