// Dynamic Bilingual Move Explanation & Live Threat Interpreter
// Generates concise, concrete tactical explanations for why a selected move is rated
// Best, Good, Inaccuracy, Mistake, or Blunder — and interprets the engine's immediate
// threat / best response line for both raw move records and analyzed matches.
import { uciToCoords } from './stockfishAgent.ts';
import { formatEvalWhite, formatUciReadable } from './postGameAnalyzer.ts';
import { isSquareAttacked, type ReplayCell, type ReplayFrame, type ReplayPieceType } from './gameReplay.ts';
import { analyzeMoveTactics } from '../../shared/tacticalAnalyzer.ts';
import type { AnalyzedMoveItem, MoveQuality } from '../data/matchRecords';
import type { Locale } from '../i18n/locale';

export interface LivePositionHint {
  fen: string;
  cpWhite: number;
  isMate: boolean;
  mateWhite?: number;
  bestMove?: string; // Engine's best response / immediate threat from this position
  pv?: string[];
}

export interface MoveRationale {
  badgeLabel: string;
  quality: MoveQuality | 'live' | 'start';
  headline: string;
  explanation: string;
  threatSummary: string | null;
  pvReadable: string | null;
  evalDeltaText: string | null;
}

const PIECE_NAME: Record<Locale, Record<ReplayPieceType, string>> = {
  zh: { p: '兵', n: '马', b: '象', r: '车', q: '后', k: '王' },
  en: { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' },
};

const PIECE_VAL: Record<ReplayPieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

function describeUciAction(
  boardBefore: (ReplayCell | null)[][],
  uci: string,
  locale: Locale
): {
  mover: ReplayCell | null;
  captured: ReplayCell | null;
  isCastle: boolean;
  isPromotion: boolean;
  readable: string;
} {
  const coords = uciToCoords(uci);
  const readable = formatUciReadable(uci);
  if (!coords) {
    return { mover: null, captured: null, isCastle: false, isPromotion: false, readable };
  }
  const mover = boardBefore[coords.fromR]?.[coords.fromC] || null;
  let captured = boardBefore[coords.toR]?.[coords.toC] || null;
  if (
    mover?.type === 'p' &&
    coords.fromC !== coords.toC &&
    !captured &&
    boardBefore[coords.fromR]?.[coords.toC]?.type === 'p'
  ) {
    captured = boardBefore[coords.fromR][coords.toC];
  }
  const isCastle =
    mover?.type === 'k' && coords.fromR === coords.toR && Math.abs(coords.toC - coords.fromC) === 2;
  const isPromotion = mover?.type === 'p' && (coords.toR === 0 || coords.toR === 7);

  // Use locale strictly to avoid unused param warning when extended
  void locale;
  return { mover, captured, isCastle, isPromotion, readable };
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function squareLabel(r: number, c: number): string {
  return `${FILES[c]}${8 - r}`;
}

/**
 * Pieces of `side` that are attacked and not defended.
 *
 * This is what makes a bad move concrete: instead of "you weakened your position",
 * the panel can say "your knight on f5 is hanging, that is 3 points".
 */
function hangingPieces(
  board: (ReplayCell | null)[][],
  side: 'w' | 'b',
): { square: string; type: ReplayPieceType; value: number }[] {
  const enemy = side === 'w' ? 'b' : 'w';
  const found: { square: string; type: ReplayPieceType; value: number }[] = [];

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = board[r]?.[c];
      if (!cell || cell.color !== side || cell.type === 'k') continue;
      if (isSquareAttacked(board, r, c, enemy) && !isSquareAttacked(board, r, c, side)) {
        found.push({ square: squareLabel(r, c), type: cell.type, value: PIECE_VAL[cell.type] });
      }
    }
  }

  return found.sort((a, b) => b.value - a.value);
}

/**
 * What the recommended move actually achieves, phrased from the board before it.
 * Returns null when nothing specific can be claimed, so the caller can fall back to
 * a neutral sentence rather than inventing a reason.
 */
function describeBenefit(
  board: (ReplayCell | null)[][],
  uci: string,
  locale: Locale,
): string | null {
  const info = describeUciAction(board, uci, locale);
  if (!info.mover) return null;
  const pNames = PIECE_NAME[locale];
  const isEn = locale === 'en';

  if (info.captured) {
    const name = pNames[info.captured.type];
    const value = PIECE_VAL[info.captured.type];
    return isEn ? `win the ${name} (+${value})` : `吃掉对方${name}（+${value} 分）`;
  }
  if (info.isPromotion) {
    return isEn ? 'promote the pawn' : '把兵升变，直接换成强力子力';
  }
  if (info.isCastle) {
    return isEn ? 'castle the king to safety' : '完成易位，先把王放安全';
  }
  return null;
}

export function buildMoveRationale(params: {
  frame: ReplayFrame;
  prevFrame: ReplayFrame | null;
  analyzedMove: AnalyzedMoveItem | null;
  prevAnalyzedMove: AnalyzedMoveItem | null;
  liveHint: LivePositionHint | null;
  playerColor: 'w' | 'b';
  locale: Locale;
}): MoveRationale {
  const { frame, prevFrame, analyzedMove, prevAnalyzedMove, liveHint, playerColor, locale } = params;
  const isEn = locale === 'en';
  const pNames = PIECE_NAME[locale];

  // Format threat / best response from current frame.fen
  const threatUci = liveHint?.bestMove;
  const threatInfo = threatUci ? describeUciAction(frame.board, threatUci, locale) : null;
  const pvReadable =
    liveHint?.pv && liveHint.pv.length > 1
      ? liveHint.pv.slice(0, 3).map(formatUciReadable).join(' · ')
      : null;

  let threatSummary: string | null = null;
  if (threatUci && threatInfo) {
    const responderIsOpponent = frame.turn !== playerColor;
    const roleLabel = isEn
      ? responderIsOpponent
        ? 'Opponent threat / best reply'
        : 'Your best continuation'
      : responderIsOpponent
      ? '对手最强威胁 / 最佳应对'
      : '己方最佳后续着法';

    if (threatInfo.captured) {
      const capName = pNames[threatInfo.captured.type];
      threatSummary = isEn
        ? `${roleLabel}: ${threatInfo.readable} (captures ${capName})`
        : `${roleLabel}：${threatInfo.readable}（可吃掉${capName}）`;
    } else if (threatInfo.isCastle) {
      threatSummary = isEn
        ? `${roleLabel}: ${threatInfo.readable} (castles to safety)`
        : `${roleLabel}：${threatInfo.readable}（完成王车易位）`;
    } else if (threatInfo.isPromotion) {
      threatSummary = isEn
        ? `${roleLabel}: ${threatInfo.readable} (pawn promotion)`
        : `${roleLabel}：${threatInfo.readable}（小兵升变）`;
    } else {
      threatSummary = isEn
        ? `${roleLabel}: ${threatInfo.readable}`
        : `${roleLabel}：${threatInfo.readable}`;
    }
  }

  // Ply 0: Starting Position
  if (frame.ply === 0 || !frame.uci) {
    return {
      badgeLabel: isEn ? 'Start' : '开局',
      quality: 'start',
      headline: isEn ? 'Starting Position' : '初始局面',
      explanation: isEn
        ? 'Step through moves or click any move in the record to inspect threats, engine suggestions, and move ratings.'
        : '点击右侧着法或使用方向键逐着回看，棋盘将实时标出引擎建议的威胁与应对路线。',
      threatSummary,
      pvReadable,
      evalDeltaText: null,
    };
  }

  const played = prevFrame
    ? describeUciAction(prevFrame.board, frame.uci, locale)
    : { mover: null, captured: null, isCastle: false, isPromotion: false, readable: frame.displayMove || formatUciReadable(frame.uci) };

  const moverSide = frame.sideMoved || 'w';
  const enemySide = moverSide === 'w' ? 'b' : 'w';
  const pieceWord = played.mover ? pNames[played.mover.type] : isEn ? 'piece' : '棋子';
  const deliveredCheck = Boolean(frame.checkedKing);

  // Check if the moved piece landed on a square attacked by enemy and not defended (or attacked by cheaper piece)
  let landedHanging = false;
  if (frame.lastMove && played.mover) {
    const { toR, toC } = frame.lastMove;
    const attackedByEnemy = isSquareAttacked(frame.board, toR, toC, enemySide);
    const defendedByOwn = isSquareAttacked(frame.board, toR, toC, moverSide);
    if (attackedByEnemy && !defendedByOwn && PIECE_VAL[played.mover.type] >= 1) {
      landedHanging = true;
    }
  }

  // Case A: Full Stockfish Analysis Available for this ply
  if (analyzedMove) {
    const q = analyzedMove.quality;
    const beforeCp = prevAnalyzedMove ? prevAnalyzedMove.evalAfterWhiteCp : 20;
    const afterCp = analyzedMove.evalAfterWhiteCp;
    const beforeStr = formatEvalWhite(beforeCp, prevAnalyzedMove?.mateAfterWhite);
    const afterStr = formatEvalWhite(afterCp, analyzedMove.mateAfterWhite);
    const evalDeltaText = `${beforeStr} → ${afterStr}`;
    const bestAlt = analyzedMove.bestUci ? formatUciReadable(analyzedMove.bestUci) : null;
    const bestAltInfo =
      analyzedMove.bestUci && prevFrame
        ? describeUciAction(prevFrame.board, analyzedMove.bestUci, locale)
        : null;
    const lossStr = `${analyzedMove.winLossPct.toFixed(1)}%`;

    const badgeMap: Record<MoveQuality, string> = isEn
      ? { book: 'Book Move', best: 'Best Move', good: 'Good Move', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder', miss: 'Missed Chance' }
      : { book: '开局定式', best: '最佳', good: '良好', inaccuracy: '不精确', mistake: '失误', blunder: '漏着', miss: '错失' };

    const headline = `${frame.moveNumber}. ${frame.displayMove} · ${badgeMap[q]}`;
    let explanation = '';

    if (q === 'best') {
      if (played.isCastle) {
        explanation = isEn
          ? 'Top engine choice — castling shelters the king and connects the rooks at the ideal moment.'
          : '与引擎首选完全一致：及时完成王车易位，巩固王城安全并连通双车。';
      } else if (played.isPromotion) {
        explanation = isEn
          ? 'Top engine choice — promoting decisively converts the pawn into winning material.'
          : '精准推进升变，直接将兵力转化为决定性胜势，与引擎首选吻合。';
      } else if (deliveredCheck && played.captured) {
        explanation = isEn
          ? `Top engine choice — captures the ${pNames[played.captured.type]} with check, seizing the initiative with tempo.`
          : `与引擎首选一致：带将军吃掉对方${pNames[played.captured.type]}，一举抢占先手节奏。`;
      } else if (played.captured) {
        explanation = isEn
          ? `Top engine choice — cleanly wins the ${pNames[played.captured.type]} and keeps full control of the position.`
          : `果断吃掉对方${pNames[played.captured.type]}，准确抓住战机并与引擎首选一致。`;
      } else if (deliveredCheck) {
        explanation = isEn
          ? 'Top engine choice — a forcing check that restricts the enemy king and maintains strong pressure.'
          : '精准的强制将军着法，有效压缩对方王的活动空间并牢牢掌握主动权。';
      } else {
        explanation = isEn
          ? 'Matched the top Stockfish line — improves piece coordination and maintains optimal pressure.'
          : '与 Stockfish 首选吻合，准确把握了子力协调与局面节奏。';
      }
    } else if (q === 'good') {
      explanation = isEn
        ? `A solid practical move (only -${lossStr} win probability). Keeps your structure sound${bestAlt ? `; Stockfish slightly preferred ${bestAlt}` : ''}.`
        : `这步棋本身不错但不够锐利（胜率仅微降 ${lossStr}），局面保持平衡${bestAlt ? `；引擎略偏爱 ${bestAlt}` : ''}。`;
    } else if (q === 'book') {
      explanation = isEn
        ? 'Opening theory — this move is part of a known line, so it is not graded on engine deltas. Judging it by the evaluation alone would mark normal developing moves as mistakes.'
        : '开局定式内的着法：这一路是公认的开局走法，不按引擎分数评级——否则正常的出子着法都会被判成失误。';
    } else if (q === 'inaccuracy' || q === 'miss' || q === 'mistake' || q === 'blunder') {
      // Try deep chess.js tactical fact analysis first so review matches the Grandmaster Sparring Coach
      let tacticalLine: string | null = null;
      if (prevFrame?.fen && analyzedMove.bestUci && frame.uci) {
        try {
          const refPv =
            liveHint?.pv && liveHint.pv.length > 0
              ? liveHint.pv
              : liveHint?.bestMove
              ? [liveHint.bestMove]
              : [];
          const sign = moverSide === 'w' ? 1 : -1;
          const facts = analyzeMoveTactics({
            fenBefore: prevFrame.fen,
            playedUci: frame.uci,
            bestUci: analyzedMove.bestUci,
            refutationPvUci: refPv,
            bestCp: beforeCp * sign,
            playedCp: afterCp * sign,
            winLossPct: analyzedMove.winLossPct,
            missedForcedMate:
              Boolean(prevAnalyzedMove?.mateAfterWhite && prevAnalyzedMove.mateAfterWhite * sign > 0) &&
              !(analyzedMove.mateAfterWhite && analyzedMove.mateAfterWhite * sign > 0),
            blunderedIntoMate:
              Boolean(analyzedMove.mateAfterWhite && analyzedMove.mateAfterWhite * sign < 0),
            mateInForBest: prevAnalyzedMove?.mateAfterWhite ? prevAnalyzedMove.mateAfterWhite * sign : undefined,
            mateInForOpponent: analyzedMove.mateAfterWhite ? analyzedMove.mateAfterWhite * sign : undefined,
          });

          const prefix =
            q === 'blunder'
              ? isEn
                ? `Blunder (-${lossStr}, ${evalDeltaText}). `
                : `漏着（胜率 -${lossStr}，${evalDeltaText}）：`
              : q === 'mistake'
              ? isEn
                ? `Mistake (-${lossStr}, ${evalDeltaText}). `
                : `失误（胜率 -${lossStr}，${evalDeltaText}）：`
              : q === 'miss'
              ? isEn
                ? `Missed chance (-${lossStr}, ${evalDeltaText}). `
                : `错失良机（胜率 -${lossStr}，${evalDeltaText}）：`
              : isEn
              ? `Inaccuracy (-${lossStr}, ${evalDeltaText}). `
              : `不够精确（胜率 -${lossStr}，${evalDeltaText}）：`;

          const motifTagStr =
            (isEn ? facts.motifLabelsEn : facts.motifLabelsZh).length > 0
              ? isEn
                ? `[${facts.motifLabelsEn.join(' · ')}] `
                : `【${facts.motifLabelsZh.join(' · ')}】`
              : '';

          const benefit =
            bestAlt && prevFrame && analyzedMove.bestUci
              ? describeBenefit(prevFrame.board, analyzedMove.bestUci, locale)
              : null;
          const altCoordSuffix = bestAlt
            ? isEn
              ? ` Recommended: ${bestAlt}${benefit ? ` (${benefit})` : ''}.`
              : ` 推荐 ${bestAlt}${benefit ? `（${benefit}）` : ''}。`
            : '';

          if (q === 'miss' || q === 'inaccuracy') {
            tacticalLine = isEn
              ? `${prefix}${motifTagStr}${facts.whyBadEn} ${facts.whyBestEn}${altCoordSuffix}`
              : `${prefix}${motifTagStr}${facts.whyBadZh}${facts.whyBestZh}${altCoordSuffix}`;
          } else {
            tacticalLine = isEn
              ? `${prefix}${motifTagStr}${facts.whyBadEn} ${facts.opponentPlanEn} ${facts.whyBestEn}${altCoordSuffix}`
              : `${prefix}${motifTagStr}${facts.whyBadZh}${facts.opponentPlanZh}${facts.whyBestZh}${altCoordSuffix}`;
          }
        } catch {
          tacticalLine = null;
        }
      }

      if (tacticalLine) {
        explanation = tacticalLine;
      } else {
        const worst = hangingPieces(frame.board, moverSide)[0] ?? null;
        const benefit =
          bestAlt && prevFrame && analyzedMove.bestUci
            ? describeBenefit(prevFrame.board, analyzedMove.bestUci, locale)
            : null;
        const reason = worst
          ? isEn
            ? `Your ${pNames[worst.type]} on ${worst.square} is undefended (-${worst.value}).`
            : `${worst.square} 的${pNames[worst.type]}无人保护（亏 ${worst.value} 分）。`
          : threatInfo?.captured && threatUci
          ? isEn
            ? `The reply ${threatInfo.readable} wins your ${pNames[threatInfo.captured.type]}.`
            : `对手用 ${threatInfo.readable} 可吃掉你的${pNames[threatInfo.captured.type]}。`
          : isEn
          ? `Evaluation shifts ${evalDeltaText}.`
          : `评分变化为 ${evalDeltaText}。`;
        const fix = bestAlt
          ? isEn
            ? ` ${bestAlt} was stronger${benefit ? ` (${benefit})` : ''}.`
            : ` 推荐改走 ${bestAlt}${benefit ? `（${benefit}）` : ''}。`
          : '';
        explanation = isEn
          ? `${badgeMap[q]}, -${lossStr} win chance. ${reason}${fix}`
          : `${badgeMap[q]}，胜率下降 ${lossStr}。${reason}${fix}`;
      }
    }

    return {
      badgeLabel: badgeMap[q],
      quality: q,
      headline,
      explanation,
      threatSummary,
      pvReadable,
      evalDeltaText,
    };
  }

  // Case B: Raw Move Record (before batch Stockfish analysis) with live engine hint
  const evalText = liveHint
    ? formatEvalWhite(liveHint.cpWhite, liveHint.mateWhite)
    : null;

  let rawExplanation = '';
  if (landedHanging && threatInfo?.captured && threatUci) {
    rawExplanation = isEn
      ? `Warning: this ${pieceWord} move leaves a piece vulnerable — engine highlights the immediate threat ${threatInfo.readable} capturing the ${pNames[threatInfo.captured.type]}.`
      : `注意：此步动${pieceWord}暴露出防守空当，引擎标出即时威胁 ${threatInfo.readable}（可直接吃掉${pNames[threatInfo.captured.type]}）。`;
  } else if (deliveredCheck) {
    rawExplanation = isEn
      ? `Delivers check with the ${pieceWord}.${threatInfo ? ` Best response line starts with ${threatInfo.readable}.` : ''}`
      : `使用${pieceWord}发起将军。${threatInfo ? `引擎建议的最佳应对为 ${threatInfo.readable}。` : ''}`;
  } else if (played.captured) {
    rawExplanation = isEn
      ? `Captures the ${pNames[played.captured.type]}.${threatInfo ? ` Engine recommends responding with ${threatInfo.readable}.` : ''}`
      : `吃掉对方${pNames[played.captured.type]}。${threatInfo ? `引擎判断当前最佳应对/反击为 ${threatInfo.readable}。` : ''}`;
  } else if (threatInfo) {
    rawExplanation = isEn
      ? `Live engine evaluation is ${evalText || '0.0'}. Highlighted blue arrow shows the strongest next response (${threatInfo.readable}).`
      : `当前即时局势评分 ${evalText || '0.0'}，棋盘蓝色箭头标出了引擎计算的最强威胁 / 最佳应对（${threatInfo.readable}）。`;
  } else {
    rawExplanation = isEn
      ? 'Computing live engine response for this position...'
      : '正在使用离线引擎计算当前局面的最佳应对与威胁...';
  }

  return {
    badgeLabel: isEn ? 'Live Engine' : '即时引擎',
    quality: 'live',
    headline: `${frame.moveNumber}. ${frame.displayMove}`,
    explanation: rawExplanation,
    threatSummary,
    pvReadable,
    evalDeltaText: evalText,
  };
}
