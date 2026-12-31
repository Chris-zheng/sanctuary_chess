import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import {
  TRAINER_THEME_OPTIONS,
  buildThemePracticeTasks,
  getTrainerThemeCounts,
  type DailyTrainingPack,
  type DailyTrainingTask,
  type TrainerThemeFilter,
} from '../../shared/dailyTraining';
import { ChessPieceSvg } from './GameReviewBoard';
import { uciToCoords } from '../ai/stockfishAgent';
import { wizardAudio } from '../audio/wizardAudio';
import { pieceCharToType, squareToPan } from '../audio/proceduralSynth';
import type { Locale } from '../i18n/locale';

interface DailyTrainingModalProps {
  open: boolean;
  locale: Locale;
  pack: DailyTrainingPack;
  completedIds: string[];
  allSolvedIds?: string[];
  streakDays: number;
  onClose: () => void;
  onChangeTargetCount: (count: 3 | 4 | 5) => void;
  onTaskCompleted: (task: DailyTrainingTask, usedHint: boolean) => void;
  onLaunchEndgameIn3D: (task: DailyTrainingTask) => void;
  onPlayOutIn3D: (fen: string, playerColor: 'w' | 'b', aiElo: number) => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

type PuzzlePlayStatus = 'idle' | 'advancing' | 'wrong' | 'solved';

function squareCenterSvg(r: number, c: number, flipped: boolean): { x: number; y: number } {
  const visualC = flipped ? 7 - c : c;
  const visualR = flipped ? 7 - r : r;
  return { x: visualC * 100 + 50, y: visualR * 100 + 50 };
}

function buildArrowGeometry(
  fromR: number,
  fromC: number,
  toR: number,
  toC: number,
  flipped: boolean
) {
  const start = squareCenterSvg(fromR, fromC, flipped);
  const end = squareCenterSvg(toR, toC, flipped);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return null;
  const ux = dx / dist;
  const uy = dy / dist;
  const sx = start.x + ux * 20;
  const sy = start.y + uy * 20;
  const tipX = end.x - ux * 10;
  const tipY = end.y - uy * 10;
  const baseX = tipX - ux * 26;
  const baseY = tipY - uy * 26;
  const px = -uy;
  const py = ux;
  const headPoints = [
    `${tipX.toFixed(1)},${tipY.toFixed(1)}`,
    `${(baseX + px * 19).toFixed(1)},${(baseY + py * 19).toFixed(1)}`,
    `${(baseX - px * 19).toFixed(1)},${(baseY - py * 19).toFixed(1)}`,
  ].join(' ');
  return { x1: sx, y1: sy, x2: baseX + ux * 3, y2: baseY + uy * 3, headPoints };
}

export const DailyTrainingModal: React.FC<DailyTrainingModalProps> = ({
  open,
  locale,
  pack,
  completedIds,
  allSolvedIds,
  streakDays,
  onClose,
  onChangeTargetCount,
  onTaskCompleted,
  onLaunchEndgameIn3D,
  onPlayOutIn3D,
}) => {
  const isEn = locale === 'en';
  const [activeTheme, setActiveTheme] = useState<TrainerThemeFilter>('daily');
  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [boardFen, setBoardFen] = useState<string>('');
  const [selectedSq, setSelectedSq] = useState<Square | null>(null);
  const [solutionPly, setSolutionPly] = useState<number>(0);
  const [status, setStatus] = useState<PuzzlePlayStatus>('idle');
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [hadMistake, setHadMistake] = useState<boolean>(false);
  const [lastMoveSq, setLastMoveSq] = useState<{ from: string; to: string } | null>(null);
  const [wrongMsg, setWrongMsg] = useState<string>('');
  const replyTimerRef = useRef<number | null>(null);
  const solvedTimerRef = useRef<number | null>(null);

  const themeCounts = useMemo(() => getTrainerThemeCounts(), []);
  const dailyCompletedSet = useMemo(() => new Set(completedIds), [completedIds]);
  const allCompletedSet = useMemo(() => {
    const merged = new Set(completedIds);
    if (allSolvedIds) {
      for (const id of allSolvedIds) merged.add(id);
    }
    return merged;
  }, [completedIds, allSolvedIds]);

  const completedSet = activeTheme === 'daily' ? dailyCompletedSet : allCompletedSet;

  const visibleTasks = useMemo(() => {
    if (activeTheme === 'daily') return pack.tasks;
    return buildThemePracticeTasks(activeTheme, pack.effectiveElo);
  }, [activeTheme, pack.tasks, pack.effectiveElo]);

  const activeThemeMeta = useMemo(
    () => TRAINER_THEME_OPTIONS.find((opt) => opt.id === activeTheme) || TRAINER_THEME_OPTIONS[0],
    [activeTheme],
  );

  const activeTask = useMemo(() => {
    if (visibleTasks.length === 0) return null;
    const found = visibleTasks.find((t) => t.id === selectedTaskId);
    if (found) return found;
    return visibleTasks.find((t) => !completedSet.has(t.id)) || visibleTasks[0];
  }, [visibleTasks, selectedTaskId, completedSet]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (replyTimerRef.current) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    if (solvedTimerRef.current) {
      window.clearTimeout(solvedTimerRef.current);
      solvedTimerRef.current = null;
    }
    if (!activeTask) return;
    setSelectedTaskId(activeTask.id);
    setBoardFen(activeTask.fen);
    setSelectedSq(null);
    setSolutionPly(0);
    setStatus(completedSet.has(activeTask.id) && activeTask.kind !== 'endgame' ? 'solved' : 'idle');
    setHintLevel(0);
    setHadMistake(false);
    setLastMoveSq(null);
    setWrongMsg('');
  }, [activeTask?.id, open]);

  useEffect(() => {
    return () => {
      if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
      if (solvedTimerRef.current) window.clearTimeout(solvedTimerRef.current);
    };
  }, []);

  const chess = useMemo(() => {
    if (!boardFen) return null;
    try {
      return new Chess(boardFen);
    } catch {
      return null;
    }
  }, [boardFen]);

  const legalTargets = useMemo(() => {
    if (!chess || !selectedSq || !activeTask) return new Set<string>();
    if (activeTask.kind === 'endgame' || status === 'solved' || status === 'advancing') {
      return new Set<string>();
    }
    const moves = chess.moves({ square: selectedSq, verbose: true });
    return new Set(moves.map((m) => m.to));
  }, [chess, selectedSq, activeTask, status]);

  if (!open) return null;

  const doneCount = visibleTasks.filter((t) => completedSet.has(t.id)).length;
  const totalCount = visibleTasks.length;
  const allDone = totalCount > 0 && doneCount >= totalCount;
  const flipped = activeTask?.playerSide === 'b';
  const expectedUci = activeTask?.solutionUci?.[solutionPly] || '';
  const hintFromSq = hintLevel >= 1 && expectedUci.length >= 4 ? expectedUci.slice(0, 2) : null;

  const hintArrow = (() => {
    if (hintLevel < 2 || !expectedUci || expectedUci.length < 4) return null;
    const coords = uciToCoords(expectedUci);
    if (!coords) return null;
    return buildArrowGeometry(coords.fromR, coords.fromC, coords.toR, coords.toC, flipped);
  })();

  const handleSelectTheme = (nextTheme: TrainerThemeFilter) => {
    setActiveTheme(nextTheme);
    setSelectedTaskId('');
  };

  const handleResetTask = () => {
    if (!activeTask) return;
    if (replyTimerRef.current) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    if (solvedTimerRef.current) {
      window.clearTimeout(solvedTimerRef.current);
      solvedTimerRef.current = null;
    }
    setBoardFen(activeTask.fen);
    setSelectedSq(null);
    setSolutionPly(0);
    setStatus('idle');
    setHintLevel(0);
    setLastMoveSq(null);
    setWrongMsg('');
  };

  const handleNextTask = () => {
    if (!activeTask || visibleTasks.length <= 1) return;
    const idx = visibleTasks.findIndex((t) => t.id === activeTask.id);
    const nextUnsolved = visibleTasks.find((t, i) => i !== idx && !completedSet.has(t.id));
    if (nextUnsolved) {
      setSelectedTaskId(nextUnsolved.id);
    } else {
      setSelectedTaskId(visibleTasks[(idx + 1) % visibleTasks.length].id);
    }
  };

  const tryPlayerMove = (fromSq: Square, toSq: Square) => {
    if (!chess || !activeTask || !activeTask.solutionUci || activeTask.kind === 'endgame') return;
    if (status === 'solved' || status === 'advancing') return;

    const expected = activeTask.solutionUci[solutionPly]?.toLowerCase() || '';
    const expectedPromo = expected.length >= 5 ? (expected[4] as 'q' | 'r' | 'b' | 'n') : undefined;
    const clone = new Chess(chess.fen());
    let applied = null;
    try {
      applied = clone.move({
        from: fromSq,
        to: toSq,
        promotion: expectedPromo || 'q',
      });
    } catch {
      applied = null;
    }
    if (!applied) return;

    const playedUci = `${applied.from}${applied.to}${applied.promotion || ''}`.toLowerCase();
    const isExactMatch = playedUci === expected || (expected.length === 4 && playedUci.slice(0, 4) === expected);
    const isAltMateWin = clone.isCheckmate();

    const playBoardMoveAudio = (
      moveObj: { piece: string; captured?: string; promotion?: string; flags: string; to: string },
      resultingBoard: Chess
    ) => {
      const pan = squareToPan(moveObj.to, flipped);
      const pieceType = pieceCharToType(moveObj.piece);
      if (moveObj.promotion) {
        wizardAudio.playPromotion(pan);
      } else if (moveObj.captured) {
        const victimType = pieceCharToType(moveObj.captured);
        wizardAudio.playCaptureContact(pieceType, victimType, pan);
        wizardAudio.playCaptureImpact(victimType, pan);
      } else if (moveObj.flags.includes('k') || moveObj.flags.includes('q')) {
        wizardAudio.playCastle(pan);
      } else {
        wizardAudio.playMoveLand(pieceType, pan);
      }
      if (resultingBoard.inCheck() && !resultingBoard.isCheckmate()) {
        wizardAudio.playCheck(false);
      }
    };

    if (isExactMatch || isAltMateWin) {
      playBoardMoveAudio(applied, clone);
      setBoardFen(clone.fen());
      setLastMoveSq({ from: applied.from, to: applied.to });
      setSelectedSq(null);
      setWrongMsg('');

      const nextPly = solutionPly + 1;
      const isFinished = isAltMateWin || nextPly >= activeTask.solutionUci.length;
      if (isFinished) {
        setStatus('solved');
        if (solvedTimerRef.current) window.clearTimeout(solvedTimerRef.current);
        solvedTimerRef.current = window.setTimeout(() => {
          solvedTimerRef.current = null;
          wizardAudio.playPuzzleSolved();
        }, 140);
        onTaskCompleted(activeTask, hintLevel > 0 || hadMistake);
      } else {
        // Auto-play opponent forced reply
        setStatus('advancing');
        const replyUci = activeTask.solutionUci[nextPly];
        replyTimerRef.current = window.setTimeout(() => {
          const afterReply = new Chess(clone.fen());
          try {
            const rep = afterReply.move({
              from: replyUci.slice(0, 2),
              to: replyUci.slice(2, 4),
              promotion: replyUci.length >= 5 ? (replyUci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
            });
            if (rep) {
              playBoardMoveAudio(rep, afterReply);
              setBoardFen(afterReply.fen());
              setLastMoveSq({ from: rep.from, to: rep.to });
              setSolutionPly(nextPly + 1);
              setHintLevel(0);
              setStatus('idle');
            }
          } catch {
            setStatus('solved');
            onTaskCompleted(activeTask, hintLevel > 0 || hadMistake);
          }
        }, 420);
      }
    } else {
      wizardAudio.playInvalidMove(squareToPan(toSq, flipped));
      setHadMistake(true);
      setStatus('wrong');
      setSelectedSq(null);
      if (
        activeTask.kind === 'mistake' &&
        activeTask.playedUci &&
        playedUci.slice(0, 4) === activeTask.playedUci.slice(0, 4)
      ) {
        setWrongMsg(
          isEn
            ? `That repeats your original game blunder (${activeTask.playedSan || playedUci}). Try a stronger move!`
            : `这步重复了你实战中的失误（${activeTask.playedSan || playedUci}），换个思路再算一步！`
        );
      } else {
        setWrongMsg(
          isEn
            ? `${applied.san} isn't the sharpest move here. Try again or tap Hint.`
            : `${applied.san} 不是本题最佳着法，再试一次或点击提示。`
        );
      }
    }
  };

  const handleSquareClick = (sqName: Square) => {
    if (!chess || !activeTask || activeTask.kind === 'endgame') return;
    if (status === 'solved' || status === 'advancing') return;

    if (selectedSq && legalTargets.has(sqName)) {
      tryPlayerMove(selectedSq, sqName);
      return;
    }

    const piece = chess.get(sqName);
    if (piece && piece.color === chess.turn()) {
      const nextSel = sqName === selectedSq ? null : sqName;
      setSelectedSq(nextSel);
      if (nextSel) {
        wizardAudio.playSelect(pieceCharToType(piece.type), squareToPan(sqName, flipped));
      }
      if (status === 'wrong') {
        setStatus('idle');
        setWrongMsg('');
      }
    } else {
      setSelectedSq(null);
    }
  };

  const boardGrid = chess ? chess.board() : [];
  const visualRows = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const visualCols = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  return (
    <div
      className="modal-backdrop open"
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Daily Training Pack' : '每日个性化训练'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="history-modal daily-training-modal">
        <div className="modal-head daily-modal-head">
          <div className="daily-head-main">
            <div className="daily-head-title-row">
              <h2 className="modal-title">
                {isEn ? 'Puzzle & Endgame Trainer' : '战术题与残局训练营'}
              </h2>
              <span className="daily-meta-inline">
                <span>ELO {pack.effectiveElo}</span>
                <span aria-hidden="true">·</span>
                <span className="daily-meta-accent">
                  {doneCount}/{totalCount}
                </span>
                {streakDays > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="daily-meta-streak">
                      {isEn ? `${streakDays}d streak` : `连续 ${streakDays} 天`}
                    </span>
                  </>
                )}
              </span>
            </div>
            <p className="daily-rationale">
              {activeTheme === 'daily'
                ? isEn
                  ? pack.rationaleEn
                  : pack.rationaleZh
                : isEn
                ? activeThemeMeta.descEn
                : activeThemeMeta.descZh}
            </p>
          </div>

          <div className="daily-head-actions">
            {activeTheme === 'daily' && (
              <div className="daily-count-picker" role="group" aria-label={isEn ? 'Daily Count' : '每日题量'}>
                {([3, 4, 5] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    className={`daily-count-btn ${pack.targetCount === cnt ? 'active' : ''}`}
                    onClick={() => onChangeTargetCount(cnt)}
                  >
                    {isEn ? `${cnt}` : `${cnt}题`}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className="daily-close-btn"
              onClick={onClose}
              aria-label={isEn ? 'Close' : '关闭'}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Dedicated Tactical Theme Filter Bar */}
        <div
          className="daily-theme-bar"
          role="tablist"
          aria-label={isEn ? 'Tactical theme filter' : '战术主题筛选'}
        >
          {TRAINER_THEME_OPTIONS.map((opt) => {
            const count = opt.id === 'daily' ? pack.tasks.length : themeCounts[opt.id];
            const isSelected = activeTheme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                id={`btn-daily-theme-${opt.id}`}
                role="tab"
                aria-selected={isSelected}
                className={`daily-theme-tab ${isSelected ? 'active' : ''}`}
                onClick={() => handleSelectTheme(opt.id)}
              >
                <span>{isEn ? opt.labelEn : opt.labelZh}</span>
                <span className="daily-theme-count">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="daily-modal-body">
          {/* Left rail: Filtered tasks */}
          <aside className="daily-task-list" aria-label={isEn ? 'Training tasks' : '训练题单'}>
            {visibleTasks.map((task, index) => {
              const isDone = completedSet.has(task.id);
              const isSelected = activeTask?.id === task.id;
              return (
                <button
                  key={task.id}
                  type="button"
                  className={`daily-task-item ${isSelected ? 'active' : ''} ${isDone ? 'done' : ''}`}
                  onClick={() => setSelectedTaskId(task.id)}
                >
                  <div className="daily-task-item-top">
                    <span className={`daily-kind-label kind-${task.kind}`}>
                      {isEn ? task.badgeEn : task.badgeZh}
                    </span>
                    <span className="daily-task-sep" aria-hidden="true">·</span>
                    <span className="daily-task-rating">ELO {task.rating}</span>
                    <span className="daily-task-check" aria-hidden="true">
                      {isDone ? '✓' : `${index + 1}`}
                    </span>
                  </div>
                  <div className="daily-task-item-title">
                    {isEn ? task.titleEn : task.titleZh}
                  </div>
                  <div className="daily-task-item-sub">
                    {isEn ? task.reasonEn : task.reasonZh}
                  </div>
                </button>
              );
            })}

            {allDone && (
              <div className="daily-all-done-card">
                <div className="daily-all-done-title">
                  {activeTheme === 'daily'
                    ? isEn
                      ? 'Today’s pack complete!'
                      : '今日训练全部打卡完成！'
                    : isEn
                    ? `All ${activeThemeMeta.labelEn} drills complete!`
                    : `「${activeThemeMeta.labelZh}」专训已全部通关！`}
                </div>
                <div className="daily-all-done-sub">
                  {activeTheme === 'daily'
                    ? isEn
                      ? 'Switch a tactical theme above to keep drilling forks, pins, or endgames.'
                      : '可点击上方战术主题筛选，继续加练捉双、牵制、闪击或残局。'
                    : isEn
                    ? 'Pick another tactical theme above or replay any position to sharpen speed.'
                    : '可切换其他战术主题继续训练，或点击题目重练巩固反应速度。'}
                </div>
              </div>
            )}
          </aside>

          {/* Right workspace: Interactive puzzle / mistake / endgame board */}
          {activeTask && (
            <section className="daily-workspace">
              <div className="daily-board-col">
                <div className="daily-turn-banner">
                  <span className={`daily-side-dot ${activeTask.playerSide === 'w' ? 'w' : 'b'}`} />
                  <span>
                    {activeTask.kind === 'endgame'
                      ? activeTask.playerSide === 'w'
                        ? isEn
                          ? 'White to play · Practice against AI'
                          : '执白先行 · 进入 3D 棋盘与 AI 实战演练'
                        : isEn
                        ? 'Black to play · Practice against AI'
                        : '执黑先行 · 进入 3D 棋盘与 AI 实战演练'
                      : activeTask.playerSide === 'w'
                      ? isEn
                        ? 'White to move — find the winning tactic'
                        : '轮到白方走棋 — 找出最佳着法'
                      : isEn
                      ? 'Black to move — find the winning tactic'
                      : '轮到黑方走棋 — 找出最佳着法'}
                  </span>
                </div>

                <div className="daily-board-frame">
                  <div className="daily-board-grid">
                    {visualRows.map((r) =>
                      visualCols.map((c) => {
                        const sqName = `${FILES[c]}${8 - r}` as Square;
                        const isLight = (r + c) % 2 === 0;
                        const cell = boardGrid[r]?.[c] || null;
                        const isSelected = selectedSq === sqName;
                        const isLegal = legalTargets.has(sqName);
                        const isLast = lastMoveSq?.from === sqName || lastMoveSq?.to === sqName;
                        const isHintSq = hintFromSq === sqName;
                        return (
                          <button
                            key={sqName}
                            type="button"
                            className={[
                              'daily-sq',
                              isLight ? 'light' : 'dark',
                              isSelected ? 'selected' : '',
                              isLast ? 'last-move' : '',
                              isHintSq ? 'hint-sq' : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                            onClick={() => handleSquareClick(sqName)}
                            aria-label={sqName}
                          >
                            {cell && (
                              <span className="daily-piece-wrap">
                                <ChessPieceSvg cell={{ type: cell.type, color: cell.color }} />
                              </span>
                            )}
                            {isLegal && (
                              <span
                                className={`daily-legal-dot ${cell ? 'capture' : ''}`}
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>

                  {hintArrow && (
                    <svg className="daily-arrow-layer" viewBox="0 0 800 800" aria-hidden="true">
                      <line
                        x1={hintArrow.x1}
                        y1={hintArrow.y1}
                        x2={hintArrow.x2}
                        y2={hintArrow.y2}
                        stroke="rgba(245, 200, 92, 0.88)"
                        strokeWidth="18"
                        strokeLinecap="round"
                      />
                      <polygon points={hintArrow.headPoints} fill="rgba(245, 200, 92, 0.94)" />
                    </svg>
                  )}
                </div>
              </div>

              <div className="daily-detail-col">
                <div className="daily-detail-head">
                  <span className={`daily-kind-label kind-${activeTask.kind}`}>
                    {isEn ? activeTask.badgeEn : activeTask.badgeZh}
                  </span>
                  <span className="daily-task-sep" aria-hidden="true">·</span>
                  <span className="daily-detail-elo">ELO {activeTask.rating}</span>
                </div>

                <h3 className="daily-detail-title">
                  {isEn ? activeTask.titleEn : activeTask.titleZh}
                </h3>
                <p className="daily-detail-reason">
                  {isEn ? activeTask.reasonEn : activeTask.reasonZh}
                </p>

                {activeTask.kind === 'endgame' ? (
                  <div className="daily-endgame-panel">
                    <div className="daily-goal-box">
                      <span className="daily-goal-label">
                        {isEn ? 'Training Objective' : '残局训练目标'}
                      </span>
                      <span className="daily-goal-val">
                        {activeTask.endgameGoal === 'draw'
                          ? isEn
                            ? 'Hold a Draw against AI'
                            : '顶住攻势，成功守和（或反杀）'
                          : isEn
                          ? 'Convert the Advantage & Checkmate'
                          : '精准转化胜势并击败 AI'}
                      </span>
                    </div>

                    {hintLevel > 0 && (
                      <div className="daily-feedback-box is-hint">
                        {isEn ? activeTask.hintEn : activeTask.hintZh}
                      </div>
                    )}

                    <div className="daily-btn-stack">
                      <button
                        type="button"
                        className="home-primary-cta daily-cta-btn"
                        onClick={() => onLaunchEndgameIn3D(activeTask)}
                      >
                        {isEn ? 'Launch 3D Endgame Drill' : '进入 3D 棋盘与 AI 实战演练'}
                      </button>

                      <div className="daily-btn-row">
                        <button
                          type="button"
                          className="home-sec-btn"
                          onClick={() => setHintLevel(1)}
                        >
                          {isEn ? 'Show Strategy Hint' : '查看残局思路'}
                        </button>
                        {!completedSet.has(activeTask.id) && (
                          <button
                            type="button"
                            className="home-sec-btn"
                            onClick={() => onTaskCompleted(activeTask, hintLevel > 0)}
                          >
                            {isEn ? 'Mark Practiced' : '标记已练完'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="daily-puzzle-panel">
                    {status === 'wrong' && wrongMsg && (
                      <div className="daily-feedback-box is-wrong">{wrongMsg}</div>
                    )}

                    {status === 'solved' && (
                      <div className="daily-feedback-box is-solved">
                        <div className="daily-feedback-title">
                          {isEn ? 'Solved!' : '解答正确！'}
                        </div>
                        <p className="daily-feedback-text">
                          {isEn ? activeTask.explanationEn : activeTask.explanationZh}
                        </p>
                      </div>
                    )}

                    {status !== 'solved' && hintLevel > 0 && (
                      <div className="daily-feedback-box is-hint">
                        {isEn ? activeTask.hintEn : activeTask.hintZh}
                      </div>
                    )}

                    <div className="daily-btn-stack">
                      {status === 'solved' ? (
                        <div className="daily-btn-row">
                          <button
                            type="button"
                            className="home-primary-cta daily-cta-btn"
                            onClick={handleNextTask}
                          >
                            {allDone
                              ? isEn
                                ? 'Review Next'
                                : '复盘下一题'
                              : isEn
                              ? 'Next Task →'
                              : '下一题 →'}
                          </button>
                          <button
                            type="button"
                            className="home-sec-btn"
                            onClick={handleResetTask}
                          >
                            {isEn ? 'Replay' : '重练本题'}
                          </button>
                        </div>
                      ) : (
                        <div className="daily-btn-row">
                          <button
                            type="button"
                            className="home-sec-btn"
                            onClick={() => setHintLevel((prev) => (prev === 0 ? 1 : 2))}
                          >
                            {hintLevel === 0
                              ? isEn
                                ? 'Hint (Highlight Piece)'
                                : '提示（高亮棋子）'
                              : isEn
                              ? 'Show Best Arrow'
                              : '显示最佳走法箭头'}
                          </button>
                          <button
                            type="button"
                            className="home-sec-btn"
                            onClick={handleResetTask}
                          >
                            {isEn ? 'Reset' : '重置局面'}
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        className="daily-3d-link-btn"
                        onClick={() =>
                          onPlayOutIn3D(activeTask.fen, activeTask.playerSide, activeTask.rating)
                        }
                      >
                        {isEn ? 'Continue this position on 3D Board' : '在 3D 棋盘上继续与 AI 对弈此局面'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
