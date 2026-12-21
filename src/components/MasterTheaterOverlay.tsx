import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getCuratedMasterGameSummaries,
  parsePgnMoves,
  type MasterBroadcastEvent,
  type MasterGameSummary,
} from '../../shared/masterBroadcast';
import {
  generateLocalMasterCommentary,
  type MasterCommentaryRequest,
  type MasterMoveCommentary,
} from '../../shared/masterCommentary';
import {
  fetchMasterEvents,
  fetchMasterRound,
  requestMasterMoveCommentary,
} from '../data/masterBroadcastClient';
import { stockfishAgent } from '../ai/stockfishAgent';
import { type Locale, UI_TEXT } from '../i18n/locale';

interface MasterTheaterOverlayProps {
  open: boolean;
  locale: Locale;
  onSyncBoard3D: (opts: {
    fen: string;
    lastMoveUci: string | null;
    previewArrowUci: string | null;
    orientation: 'w' | 'b';
    resetCamera?: boolean;
  }) => void;
  onClose: () => void;
  onPracticePosition: (fen: string, side: 'w' | 'b') => void;
}

interface PlyEngineEval {
  cpWhite: number;
  isMate: boolean;
  mateWhite: number | null;
  bestUci: string | null;
  pvUci: string[];
  altUci: string | null;
  altCpWhite: number | null;
}

function cpToWhitePct(cpWhite: number, mateWhite: number | null): number {
  if (mateWhite !== null && mateWhite !== 0) {
    return mateWhite > 0 ? 96 : 4;
  }
  const clamped = Math.max(-900, Math.min(900, cpWhite));
  const pct = 50 + 46 * (2 / (1 + Math.exp(-0.0042 * clamped)) - 1);
  return Math.max(4, Math.min(96, pct));
}

function formatEvalShort(ev: PlyEngineEval | null): string {
  if (!ev) return '0.0';
  if (ev.isMate && ev.mateWhite !== null && ev.mateWhite !== 0) {
    return `${ev.mateWhite > 0 ? '+' : '-'}M${Math.abs(ev.mateWhite)}`;
  }
  const pawns = ev.cpWhite / 100;
  if (Math.abs(pawns) < 0.12) return '0.0';
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export const MasterTheaterOverlay: React.FC<MasterTheaterOverlayProps> = ({
  open,
  locale,
  onSyncBoard3D,
  onClose,
  onPracticePosition,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];

  const [panelTab, setPanelTab] = useState<'watch' | 'browse'>('watch');
  const [browseSource, setBrowseSource] = useState<'live' | 'curated'>('live');
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [liveEvents, setLiveEvents] = useState<MasterBroadcastEvent[]>([]);
  const [liveAvailable, setLiveAvailable] = useState(false);
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [curatedGames, setCuratedGames] = useState<MasterGameSummary[]>(() =>
    getCuratedMasterGameSummaries(),
  );

  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [selectedRoundId, setSelectedRoundId] = useState<string | null>(null);
  const [roundGames, setRoundGames] = useState<MasterGameSummary[]>([]);
  const [loadingRound, setLoadingRound] = useState(false);
  const [roundError, setRoundError] = useState(false);

  const [activeGame, setActiveGame] = useState<MasterGameSummary>(() =>
    getCuratedMasterGameSummaries()[0],
  );
  const [activePly, setActivePly] = useState<number>(1);
  const [orientation, setOrientation] = useState<'w' | 'b'>('w');
  const [playing, setPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<0.75 | 1 | 2>(1);
  const [showPvArrow, setShowPvArrow] = useState(true);
  const [autoAiComment, setAutoAiComment] = useState(true);

  const [evalByPly, setEvalByPly] = useState<Record<number, PlyEngineEval>>({});
  const [commentByKey, setCommentByKey] = useState<Record<string, MasterMoveCommentary>>({});
  const [aiLoading, setAiLoading] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [cameraResetSeq, setCameraResetSeq] = useState(0);

  const evalSeqRef = useRef(0);
  const lastCameraResetSeqRef = useRef(0);
  const aiAbortRef = useRef<AbortController | null>(null);
  const activeMoveBtnRef = useRef<HTMLButtonElement | null>(null);
  const onSyncBoard3DRef = useRef(onSyncBoard3D);
  onSyncBoard3DRef.current = onSyncBoard3D;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const liveEventsRef = useRef(liveEvents);
  liveEventsRef.current = liveEvents;
  const evalByPlyRef = useRef(evalByPly);
  evalByPlyRef.current = evalByPly;
  const commentByKeyRef = useRef(commentByKey);
  commentByKeyRef.current = commentByKey;

  const parsedGame = useMemo(() => parsePgnMoves(activeGame.pgn), [activeGame.pgn]);
  const totalPlies = parsedGame.moves.length;

  const currentMove = useMemo(() => {
    if (activePly <= 0 || activePly > totalPlies) return null;
    return parsedGame.moves[activePly - 1] ?? null;
  }, [parsedGame.moves, activePly, totalPlies]);

  const currentFen = currentMove ? currentMove.fenAfter : parsedGame.initialFen;
  const currentEval = evalByPly[activePly] ?? null;
  const prevEval = activePly > 0 ? evalByPly[activePly - 1] ?? null : null;

  // Fetch Lichess live broadcasts + curated mastergames on theater open
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingEvents(true);
    fetchMasterEvents()
      .then((res) => {
        if (cancelled) return;
        setLiveEvents(res.liveEvents);
        setLiveAvailable(res.liveAvailable);
        setLlmConfigured(res.llmConfigured);
        if (res.curatedGames.length > 0) {
          setCuratedGames(res.curatedGames);
        }
        if (res.liveEvents.length > 0) {
          setSelectedEventId((prev) => prev || res.liveEvents[0].id);
          setSelectedRoundId((prev) => prev || res.liveEvents[0].activeRoundId);
          setBrowseSource('live');
        } else {
          setBrowseSource('curated');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingEvents(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Fetch selected Lichess round boards when roundId changes
  useEffect(() => {
    if (!open || !selectedRoundId) return;
    const ev = liveEventsRef.current.find((e) => e.id === selectedEventId);
    const rd = ev?.rounds.find((r) => r.id === selectedRoundId);
    let cancelled = false;
    setLoadingRound(true);
    setRoundError(false);
    fetchMasterRound(selectedRoundId, {
      event: ev?.name,
      round: rd?.name,
    })
      .then((res) => {
        if (cancelled) return;
        setRoundGames(res.games);
      })
      .catch(() => {
        if (!cancelled) {
          setRoundGames([]);
          setRoundError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRound(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, selectedRoundId, selectedEventId]);

  // Keep 3D Cathedral board synchronized with active ply, orientation & optional PV arrow
  const currentMoveUci = currentMove ? currentMove.uci : null;
  const currentEvalBestUci = currentEval?.bestUci ?? null;
  useEffect(() => {
    if (!open) return;
    const previewArrowUci =
      showPvArrow && currentEvalBestUci ? currentEvalBestUci : null;
    const shouldResetCamera = cameraResetSeq !== lastCameraResetSeqRef.current;
    lastCameraResetSeqRef.current = cameraResetSeq;
    onSyncBoard3DRef.current({
      fen: currentFen,
      lastMoveUci: currentMoveUci,
      previewArrowUci,
      orientation,
      resetCamera: shouldResetCamera,
    });
  }, [
    open,
    currentFen,
    currentMoveUci,
    currentEvalBestUci,
    showPvArrow,
    orientation,
    cameraResetSeq,
  ]);

  // Run lightweight secondary Stockfish MultiPV evaluation for active ply
  useEffect(() => {
    if (!open) return;
    if (evalByPlyRef.current[activePly]) return;
    const seq = ++evalSeqRef.current;
    const fenToEval = currentFen;
    const turn = fenToEval.split(/\s+/)[1] === 'b' ? 'b' : 'w';

    stockfishAgent
      .evaluatePositionMultiPv(fenToEval, 10, 220, 2)
      .then((cands) => {
        if (seq !== evalSeqRef.current || !cands || cands.length === 0) return;
        const best = cands[0];
        const alt = cands[1] ?? null;
        const sign = turn === 'w' ? 1 : -1;
        const cpWhite = Math.round(best.cp * sign);
        const mateWhite = best.isMate && best.mateIn ? best.mateIn * sign : null;
        const nextEval: PlyEngineEval = {
          cpWhite,
          isMate: best.isMate,
          mateWhite,
          bestUci: best.uci || null,
          pvUci: best.pv || [],
          altUci: alt?.uci || null,
          altCpWhite: alt ? Math.round(alt.cp * sign) : null,
        };
        setEvalByPly((prev) => ({ ...prev, [activePly]: nextEval }));
      })
      .catch(() => {});
  }, [open, activeGame.id, activePly, currentFen]);

  // Build request payload for the active move
  const activeCommentRequest: MasterCommentaryRequest | null = useMemo(() => {
    if (!currentMove) return null;
    return {
      gameKey: activeGame.id,
      ply: currentMove.ply,
      fenBefore: currentMove.fenBefore,
      moveUci: currentMove.uci,
      locale,
      white: activeGame.white,
      black: activeGame.black,
      event: isEn && activeGame.eventEn ? activeGame.eventEn : activeGame.event,
      opening: isEn ? activeGame.opening : activeGame.openingZh || activeGame.opening,
      evalBeforeCpWhite: prevEval?.cpWhite ?? null,
      evalAfterCpWhite: currentEval?.cpWhite ?? null,
      mateAfterWhite: currentEval?.mateWhite ?? null,
      bestUci: prevEval?.bestUci ?? null,
      pvUci: currentEval?.pvUci ?? [],
      altUci: prevEval?.altUci ?? null,
      altCpWhite: prevEval?.altCpWhite ?? null,
    };
  }, [
    currentMove,
    activeGame,
    locale,
    isEn,
    prevEval,
    currentEval,
  ]);

  const commentLookupKey = currentMove
    ? `${activeGame.id}:${currentMove.ply}:${locale}`
    : '';

  // Instant deterministic local commentary (never blank!)
  const instantLocalCommentary = useMemo(() => {
    if (!activeCommentRequest) return null;
    return generateLocalMasterCommentary(activeCommentRequest);
  }, [activeCommentRequest]);

  const displayedCommentary =
    (commentLookupKey ? commentByKey[commentLookupKey] : null) ||
    instantLocalCommentary;

  const triggerAiCommentary = useCallback(
    async (req: MasterCommentaryRequest, lookupKey: string) => {
      if (aiAbortRef.current) {
        aiAbortRef.current.abort();
      }
      const controller = new AbortController();
      aiAbortRef.current = controller;
      setAiLoading(true);
      try {
        const res = await requestMasterMoveCommentary(req, controller.signal);
        if (controller.signal.aborted) return;
        setCommentByKey((prev) => ({ ...prev, [lookupKey]: res.commentary }));
      } catch {
        // Aborted or failed -> local commentary stays visible cleanly
      } finally {
        if (aiAbortRef.current === controller) {
          aiAbortRef.current = null;
          setAiLoading(false);
        }
      }
    },
    [],
  );

  // Auto-request AI deep commentary (debounced slightly so rapid arrow-key scrubbing doesn't spam)
  useEffect(() => {
    if (!open || !autoAiComment || !activeCommentRequest || !commentLookupKey) return;
    if (commentByKeyRef.current[commentLookupKey]) return;
    // Wait briefly for Stockfish eval to ground the prompt, or proceed after 380ms
    const delayMs = currentEval ? 180 : 420;
    const timer = window.setTimeout(() => {
      if (commentByKeyRef.current[commentLookupKey]) return;
      void triggerAiCommentary(activeCommentRequest, commentLookupKey);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [
    open,
    autoAiComment,
    activeCommentRequest,
    commentLookupKey,
    currentEval,
    triggerAiCommentary,
  ]);

  useEffect(() => {
    return () => {
      if (aiAbortRef.current) {
        aiAbortRef.current.abort();
        aiAbortRef.current = null;
      }
    };
  }, []);

  // Auto-playback interval
  useEffect(() => {
    if (!open || !playing) return;
    if (activePly >= totalPlies) {
      setPlaying(false);
      return;
    }
    const intervalMs = playSpeed === 2 ? 950 : playSpeed === 0.75 ? 2400 : 1650;
    const timer = window.setTimeout(() => {
      setActivePly((p) => Math.min(totalPlies, p + 1));
    }, intervalMs);
    return () => window.clearTimeout(timer);
  }, [open, playing, activePly, totalPlies, playSpeed]);

  // Keyboard navigation (Left/Right/Space/Escape)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlaying(false);
        setActivePly((p) => Math.max(0, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlaying(false);
        setActivePly((p) => Math.min(totalPlies, p + 1));
      } else if (e.key === ' ') {
        e.preventDefault();
        setPlaying((prev) => !prev);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, totalPlies]);

  // Scroll active move into view smoothly
  useEffect(() => {
    if (!open || panelTab !== 'watch') return;
    activeMoveBtnRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [open, panelTab, activePly]);

  const handleSelectGame = useCallback((game: MasterGameSummary) => {
    setPlaying(false);
    setActiveGame(game);
    setEvalByPly({});
    setActivePly(1);
    setOrientation('w');
    setPanelTab('watch');
  }, []);

  const movePairs = useMemo(() => {
    const pairs: Array<{
      moveNo: number;
      white: (typeof parsedGame.moves)[number] | null;
      black: (typeof parsedGame.moves)[number] | null;
    }> = [];
    for (let i = 0; i < parsedGame.moves.length; i += 2) {
      pairs.push({
        moveNo: Math.floor(i / 2) + 1,
        white: parsedGame.moves[i] ?? null,
        black: parsedGame.moves[i + 1] ?? null,
      });
    }
    return pairs;
  }, [parsedGame.moves]);

  if (!open) return null;

  const whitePct = currentEval ? cpToWhitePct(currentEval.cpWhite, currentEval.mateWhite) : 50;
  const evalLabel = formatEvalShort(currentEval);
  const keyPlySet = new Set(activeGame.keyPlies ?? []);

  const tagLabel = (tag: MasterMoveCommentary['moveTag']): string => {
    switch (tag) {
      case 'brilliant':
        return t.masterTagBrilliant;
      case 'sharp':
        return t.masterTagSharp;
      case 'turning_point':
        return t.masterTagTurning;
      case 'inaccuracy':
        return t.masterTagInaccuracy;
      case 'book':
        return t.masterTagBook;
      default:
        return t.masterTagSolid;
    }
  };

  const sourceLabel = (src: MasterMoveCommentary['source']): string => {
    if (src === 'cache') return t.masterSourceCache;
    if (src === 'llm') return t.masterSourceLlm;
    return t.masterSourceLocal;
  };

  const selectedEvent = liveEvents.find((e) => e.id === selectedEventId) || null;
  const gameTitle = isEn && activeGame.eventEn ? activeGame.eventEn : activeGame.event;
  const gameOpening = isEn ? activeGame.opening : activeGame.openingZh || activeGame.opening;

  // Derive side to move & most recent PGN clock for each player up to activePly
  const sideToMove: 'w' | 'b' = currentFen.split(/\s+/)[1] === 'b' ? 'b' : 'w';
  let latestWhiteClock: string | null = null;
  let latestBlackClock: string | null = null;
  for (let i = Math.min(activePly, totalPlies) - 1; i >= 0; i--) {
    const m = parsedGame.moves[i];
    if (!m?.clock) continue;
    if (m.ply % 2 === 1 && !latestWhiteClock) latestWhiteClock = m.clock;
    if (m.ply % 2 === 0 && !latestBlackClock) latestBlackClock = m.clock;
    if (latestWhiteClock && latestBlackClock) break;
  }

  const whitePlayerCard = {
    color: 'w' as const,
    glyph: '♔',
    sideLabel: isEn ? 'White' : '白方',
    name: activeGame.white,
    elo: activeGame.whiteElo,
    clock: latestWhiteClock,
    isTurn: sideToMove === 'w',
  };
  const blackPlayerCard = {
    color: 'b' as const,
    glyph: '♚',
    sideLabel: isEn ? 'Black' : '黑方',
    name: activeGame.black,
    elo: activeGame.blackElo,
    clock: latestBlackClock,
    isTurn: sideToMove === 'b',
  };

  // Left flank matches bottom-side player (White by default); right flank matches top-side player (Black by default)
  const leftFlankPlayer = orientation === 'w' ? whitePlayerCard : blackPlayerCard;
  const rightFlankPlayer = orientation === 'w' ? blackPlayerCard : whitePlayerCard;

  return (
    <div className="master-theater-layer" role="region" aria-label={t.masterTheaterTitle}>
      {/* Top Broadcast Header Strip */}
      <header className="master-topbar">
        <div className="master-topbar-left">
          <button type="button" className="hud-btn" onClick={onClose}>
            ← {t.masterExitBtn}
          </button>
          <div className="master-topbar-match">
            <span className="master-topbar-players">
              {activeGame.white}
              {activeGame.whiteElo ? <em className="master-elo"> {activeGame.whiteElo}</em> : null}
              <span className="master-vs"> vs </span>
              {activeGame.black}
              {activeGame.blackElo ? <em className="master-elo"> {activeGame.blackElo}</em> : null}
            </span>
            <span className="master-topbar-sub">
              {gameTitle} · {activeGame.result}
              {activeGame.ongoing ? ` · ${t.masterLiveTag}` : ''}
            </span>
          </div>
        </div>

        <div className="master-topbar-actions">
          <button
            type="button"
            className="hud-btn"
            onClick={() => setCameraResetSeq((s) => s + 1)}
            title={t.camResetView}
          >
            {locale === 'zh' ? '重置视角' : 'Reset View'}
          </button>
          <button
            type="button"
            className="hud-btn"
            onClick={() => setOrientation((prev) => (prev === 'w' ? 'b' : 'w'))}
          >
            {t.masterFlipBoardBtn}
          </button>
          <button
            type="button"
            className={`hud-btn ${panelTab === 'browse' ? 'active' : ''}`}
            onClick={() => setPanelTab((prev) => (prev === 'browse' ? 'watch' : 'browse'))}
          >
            {panelTab === 'browse' ? t.masterBackToWatchBtn : t.masterSwitchGameBtn}
          </button>
          <button
            type="button"
            className="hud-btn primary"
            onClick={() => {
              setPlaying(false);
              const turn = currentFen.split(/\s+/)[1] === 'b' ? 'b' : 'w';
              onPracticePosition(currentFen, turn);
            }}
          >
            {t.masterPracticeHereBtn}
          </button>
        </div>
      </header>

      {/* Left Edge Compact Vertical Stockfish Eval Bar */}
      <aside className="master-eval-rail" aria-label={t.evalLabel}>
        <span className="master-eval-num">{evalLabel}</span>
        <div className="master-eval-track">
          <div
            className="master-eval-fill-white"
            style={{ height: `${whitePct}%` }}
          />
          <span className="master-eval-mid" aria-hidden="true" />
        </div>
      </aside>

      {/* Flanking Player Nameplates on Both Sides of the 3D Chessboard */}
      <div className="master-board-flanks" aria-label="Players">
        {[
          { sidePos: 'is-left', player: leftFlankPlayer },
          { sidePos: 'is-right', player: rightFlankPlayer },
        ].map(({ sidePos, player }) => (
          <div
            key={player.color}
            className={`master-flank-card ${sidePos} ${player.color === 'w' ? 'is-white' : 'is-black'} ${
              player.isTurn ? 'is-turn' : ''
            }`}
          >
            <div className="master-flank-head">
              <span className="master-flank-piece" aria-hidden="true">
                {player.glyph}
              </span>
              <span className="master-flank-side">{player.sideLabel}</span>
              {player.elo ? <span className="master-flank-elo">{player.elo}</span> : null}
            </div>
            <div className="master-flank-name" title={player.name}>
              {player.name}
            </div>
            {player.clock && <div className="master-flank-clock">{player.clock}</div>}
          </div>
        ))}
      </div>

      {/* Bottom Center Playback & Key-Moment Controls */}
      <div className="master-playback-bar">
        <div className="master-playback-btns">
          <button
            type="button"
            className="master-ctrl-btn"
            onClick={() => {
              setPlaying(false);
              setActivePly(0);
            }}
            disabled={activePly <= 0}
            aria-label={t.masterFirstMove}
            title={t.masterFirstMove}
          >
            ⏮
          </button>
          <button
            type="button"
            className="master-ctrl-btn"
            onClick={() => {
              setPlaying(false);
              setActivePly((p) => Math.max(0, p - 1));
            }}
            disabled={activePly <= 0}
            aria-label={t.masterPrevMove}
            title={t.masterPrevMove}
          >
            ◀
          </button>
          <button
            type="button"
            className={`master-ctrl-btn primary ${playing ? 'active' : ''}`}
            onClick={() => {
              if (activePly >= totalPlies) setActivePly(0);
              setPlaying((prev) => !prev);
            }}
            aria-label={playing ? t.masterPauseBtn : t.masterPlayBtn}
          >
            {playing ? '⏸' : '▶'}
          </button>
          <button
            type="button"
            className="master-ctrl-btn"
            onClick={() => {
              setPlaying(false);
              setActivePly((p) => Math.min(totalPlies, p + 1));
            }}
            disabled={activePly >= totalPlies}
            aria-label={t.masterNextMove}
            title={t.masterNextMove}
          >
            ▶
          </button>
          <button
            type="button"
            className="master-ctrl-btn"
            onClick={() => {
              setPlaying(false);
              setActivePly(totalPlies);
            }}
            disabled={activePly >= totalPlies}
            aria-label={t.masterLastMove}
            title={t.masterLastMove}
          >
            ⏭
          </button>
        </div>

        <input
          type="range"
          className="master-scrubber"
          min={0}
          max={totalPlies}
          value={activePly}
          onChange={(e) => {
            setPlaying(false);
            setActivePly(Number(e.target.value));
          }}
          aria-label={t.masterPlyScrubberAria}
        />

        <span className="master-ply-counter">
          {activePly}/{totalPlies}
        </span>

        <div className="master-speed-seg" role="group" aria-label={t.masterSpeedLabel}>
          {([0.75, 1, 2] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              className={`master-speed-btn ${playSpeed === sp ? 'active' : ''}`}
              onClick={() => setPlaySpeed(sp)}
            >
              {sp}x
            </button>
          ))}
        </div>
      </div>

      {/* Right Glass Commentary & Directory Panel */}
      <aside className={`master-side-panel ${mobileExpanded ? 'mobile-expanded' : ''}`}>
        <button
          type="button"
          className="master-mobile-toggle"
          onClick={() => setMobileExpanded((prev) => !prev)}
        >
          {mobileExpanded ? t.masterCollapsePanel : t.masterExpandPanel}
        </button>

        <div className="master-panel-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'watch'}
            className={`master-tab-btn ${panelTab === 'watch' ? 'active' : ''}`}
            onClick={() => setPanelTab('watch')}
          >
            {t.masterTabCommentary}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'browse'}
            className={`master-tab-btn ${panelTab === 'browse' ? 'active' : ''}`}
            onClick={() => setPanelTab('browse')}
          >
            {t.masterTabDirectory}
          </button>
        </div>

        {panelTab === 'browse' ? (
          <div className="master-directory-body">
            <div className="master-source-seg" role="group">
              <button
                type="button"
                className={`master-source-btn ${browseSource === 'live' ? 'active' : ''}`}
                onClick={() => setBrowseSource('live')}
              >
                {t.masterSourceLiveTab} ({liveEvents.length})
              </button>
              <button
                type="button"
                className={`master-source-btn ${browseSource === 'curated' ? 'active' : ''}`}
                onClick={() => setBrowseSource('curated')}
              >
                {t.masterSourceCuratedTab} ({curatedGames.length})
              </button>
            </div>

            {browseSource === 'live' ? (
              <div className="master-live-wrap">
                {loadingEvents ? (
                  <p className="master-empty-note">{t.masterLoadingLive}</p>
                ) : !liveAvailable || liveEvents.length === 0 ? (
                  <div className="master-empty-box">
                    <p className="master-empty-note">{t.masterLiveUnavailable}</p>
                    <button
                      type="button"
                      className="hud-btn primary"
                      onClick={() => setBrowseSource('curated')}
                    >
                      {t.masterJumpCuratedBtn}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="master-event-list">
                      {liveEvents.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          className={`master-event-item ${selectedEventId === ev.id ? 'active' : ''}`}
                          onClick={() => {
                            setSelectedEventId(ev.id);
                            setSelectedRoundId(ev.activeRoundId);
                          }}
                        >
                          <span className="master-event-name">{ev.name}</span>
                          <span className="master-event-meta">
                            {ev.ongoing ? t.masterLiveTag : t.masterRecentTag} · {ev.rounds.length}{' '}
                            {t.masterRoundsUnit}
                          </span>
                        </button>
                      ))}
                    </div>

                    {selectedEvent && selectedEvent.rounds.length > 1 && (
                      <div className="master-round-strip">
                        {selectedEvent.rounds.map((rd) => (
                          <button
                            key={rd.id}
                            type="button"
                            className={`master-round-btn ${selectedRoundId === rd.id ? 'active' : ''}`}
                            onClick={() => setSelectedRoundId(rd.id)}
                          >
                            {rd.name}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="master-board-list">
                      {loadingRound ? (
                        <p className="master-empty-note">{t.masterLoadingRound}</p>
                      ) : roundError ? (
                        <p className="master-empty-note">{t.masterRoundError}</p>
                      ) : roundGames.length === 0 ? (
                        <p className="master-empty-note">{t.masterNoGamesInRound}</p>
                      ) : (
                        roundGames.map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            className={`master-game-row ${activeGame.id === g.id ? 'active' : ''}`}
                            onClick={() => handleSelectGame(g)}
                          >
                            <div className="master-game-players">
                              <span>
                                ♔ {g.white} {g.whiteElo ? `(${g.whiteElo})` : ''}
                              </span>
                              <span>
                                ♚ {g.black} {g.blackElo ? `(${g.blackElo})` : ''}
                              </span>
                            </div>
                            <div className="master-game-meta">
                              {g.result} · {Math.ceil(g.moveCount / 2)} {t.masterMovesUnit}
                              {g.opening ? ` · ${g.opening}` : ''}
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="master-curated-list">
                {curatedGames.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className={`master-game-row ${activeGame.id === g.id ? 'active' : ''}`}
                    onClick={() => handleSelectGame(g)}
                  >
                    <div className="master-game-kicker">
                      {isEn && g.eventEn ? g.eventEn : g.event} · {g.result}
                    </div>
                    <div className="master-game-players">
                      <span>
                        ♔ {g.white} ({g.whiteElo}) vs ♚ {g.black} ({g.blackElo})
                      </span>
                    </div>
                    <div className="master-game-tagline">
                      {isEn ? g.taglineEn : g.taglineZh}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="master-watch-body">
            {/* Compact Match Metadata (Unboxed Typography) */}
            <div className="master-match-meta-block">
              <div className="master-match-opening">
                {activeGame.eco ? `${activeGame.eco} · ` : ''}
                {gameOpening || t.masterStandardOpening}
              </div>
              {(activeGame.taglineZh || activeGame.taglineEn) && (
                <p className="master-match-tagline">
                  {isEn ? activeGame.taglineEn : activeGame.taglineZh}
                </p>
              )}
              {activeGame.keyPlies && activeGame.keyPlies.length > 0 && (
                <div className="master-key-moments">
                  <span className="master-key-label">{t.masterKeyMomentsLabel}</span>
                  {activeGame.keyPlies.map((ply) => {
                    const m = parsedGame.moves[ply - 1];
                    if (!m) return null;
                    const moveNo = Math.ceil(ply / 2);
                    const prefix = ply % 2 === 1 ? `${moveNo}.` : `${moveNo}…`;
                    return (
                      <button
                        key={ply}
                        type="button"
                        className={`master-key-btn ${activePly === ply ? 'active' : ''}`}
                        onClick={() => {
                          setPlaying(false);
                          setActivePly(ply);
                        }}
                      >
                        {prefix}
                        {m.san}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* AI Step-by-Step Commentary Card */}
            <section className="master-commentary-card" aria-live="polite">
              <div className="master-commentary-head">
                <div className="master-commentary-title-wrap">
                  <span className="master-commentary-move">
                    {currentMove
                      ? `${Math.ceil(currentMove.ply / 2)}${currentMove.ply % 2 === 1 ? '.' : '…'} ${currentMove.san}`
                      : t.masterStartPosLabel}
                  </span>
                  {displayedCommentary && currentMove && (
                    <span className={`master-move-tag tag-${displayedCommentary.moveTag}`}>
                      {tagLabel(displayedCommentary.moveTag)}
                    </span>
                  )}
                </div>

                <div className="master-commentary-toggles">
                  <button
                    type="button"
                    className={`master-mini-toggle ${showPvArrow ? 'active' : ''}`}
                    onClick={() => setShowPvArrow((prev) => !prev)}
                    title={t.masterTogglePvArrow}
                  >
                    3D {t.masterPvArrowShort}
                  </button>
                  <button
                    type="button"
                    className={`master-mini-toggle ${autoAiComment ? 'active' : ''}`}
                    onClick={() => setAutoAiComment((prev) => !prev)}
                  >
                    {t.masterAutoAiLabel}
                  </button>
                </div>
              </div>

              {!currentMove ? (
                <p className="master-commentary-empty">{t.masterStartPosHint}</p>
              ) : (
                <>
                  {aiLoading && (
                    <div className="master-ai-loading">{t.masterAiGenerating}</div>
                  )}

                  {displayedCommentary && (
                    <div className="master-commentary-sections">
                      <h4 className="master-commentary-headline">
                        {displayedCommentary.headline}
                      </h4>

                      <div className="master-commentary-block">
                        <span className="master-block-label">{t.masterSecIntent}</span>
                        <p className="master-block-text">{displayedCommentary.intent}</p>
                      </div>

                      <div className="master-commentary-block">
                        <span className="master-block-label">{t.masterSecThreat}</span>
                        <p className="master-block-text">{displayedCommentary.threatOrLine}</p>
                      </div>

                      {displayedCommentary.alternativeNote && (
                        <div className="master-commentary-block">
                          <span className="master-block-label">{t.masterSecAlternative}</span>
                          <p className="master-block-text">
                            {displayedCommentary.alternativeNote}
                          </p>
                        </div>
                      )}

                      <div className="master-commentary-foot">
                        <span>
                          {sourceLabel(displayedCommentary.source)}
                          {currentMove.clock ? ` · ${t.masterClockPrefix} ${currentMove.clock}` : ''}
                        </span>
                        {!autoAiComment &&
                          activeCommentRequest &&
                          commentLookupKey &&
                          displayedCommentary.source === 'local' && (
                            <button
                              type="button"
                              className="master-ask-ai-btn"
                              disabled={aiLoading}
                              onClick={() =>
                                void triggerAiCommentary(activeCommentRequest, commentLookupKey)
                              }
                            >
                              {llmConfigured ? t.masterAskAiBtn : t.masterRefreshLocalBtn}
                            </button>
                          )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* Clickable 2-Column Move List */}
            <div className="master-movelist" aria-label={t.masterMoveListAria}>
              {movePairs.map((pair) => (
                <div key={pair.moveNo} className="master-move-pair">
                  <span className="master-move-no">{pair.moveNo}.</span>
                  {pair.white ? (
                    <button
                      ref={activePly === pair.white.ply ? activeMoveBtnRef : undefined}
                      type="button"
                      className={`master-move-cell ${activePly === pair.white.ply ? 'active' : ''} ${
                        keyPlySet.has(pair.white.ply) ? 'is-key' : ''
                      }`}
                      onClick={() => {
                        setPlaying(false);
                        setActivePly(pair.white!.ply);
                      }}
                    >
                      {pair.white.san}
                    </button>
                  ) : (
                    <span className="master-move-cell empty" />
                  )}
                  {pair.black ? (
                    <button
                      ref={activePly === pair.black.ply ? activeMoveBtnRef : undefined}
                      type="button"
                      className={`master-move-cell ${activePly === pair.black.ply ? 'active' : ''} ${
                        keyPlySet.has(pair.black.ply) ? 'is-key' : ''
                      }`}
                      onClick={() => {
                        setPlaying(false);
                        setActivePly(pair.black!.ply);
                      }}
                    >
                      {pair.black.san}
                    </button>
                  ) : (
                    <span className="master-move-cell empty" />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
