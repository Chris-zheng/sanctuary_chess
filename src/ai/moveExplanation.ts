// Dynamic Bilingual Move Explanation & Live Threat Interpreter
// Generates concise, concrete tactical explanations for why a selected move is rated
// Best, Good, Inaccuracy, Mistake, or Blunder — and interprets the engine's immediate
// threat / best response line for both raw move records and analyzed matches.
import { uciToCoords } from './stockfishAgent.ts';
import { formatEvalWhite, formatUciReadable } from './postGameAnalyzer.ts';
import { isSquareAttacked, type ReplayCell, type ReplayFrame, type ReplayPieceType } from './gameReplay.ts';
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
      ? { best: 'Best Move', good: 'Good Move', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder' }
      : { best: '佳着', good: '稳健', inaccuracy: '不精准', mistake: '失误', blunder: '大漏着' };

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
        : `稳健实用的实战着法（胜率仅微降 ${lossStr}），局面保持平衡${bestAlt ? `；引擎略偏爱 ${bestAlt}` : ''}。`;
    } else if (q === 'inaccuracy') {
      const missedCap =
        bestAltInfo?.captured && bestAlt
          ? isEn
            ? ` Missing ${bestAlt} (capturing the ${pNames[bestAltInfo.captured.type]}) conceded some initiative.`
            : ` 错过了更具威胁的 ${bestAlt}（吃${pNames[bestAltInfo.captured.type]}），让出了一定先手。`
          : bestAlt
          ? isEn
            ? ` Playing ${bestAlt} kept sharper control over the position.`
            : ` 改走 ${bestAlt} 能更紧凑地保持局面压力。`
          : '';
      explanation = isEn
        ? `Slight drop in precision (-${lossStr} win chance, ${evalDeltaText}).${missedCap}`
        : `精准度略有下滑（胜率 -${lossStr}，评分 ${evalDeltaText}）。${missedCap}`;
    } else if (q === 'mistake') {
      const reasonClause = landedHanging
        ? isEn
          ? `Moving the ${pieceWord} leaves it undefended on an attacked square`
          : `将${pieceWord}移至无保护的受攻格，留下了明显破绽`
        : threatInfo?.captured && threatUci
        ? isEn
          ? `It allows the strong reply ${threatInfo.readable} targeting your ${pNames[threatInfo.captured.type]}`
          : `给对手留下了强力反击 ${threatInfo.readable}（攻击${pNames[threatInfo.captured.type]}）`
        : isEn
        ? `This ${pieceWord} move significantly weakens your position`
        : `此步动${pieceWord}导致局面明显转弱`;
      const fixClause = bestAlt
        ? isEn
          ? `; ${bestAlt} was much stronger.`
          : `；更稳妥的正着是 ${bestAlt}。`
        : '.';
      explanation = isEn
        ? `${reasonClause} (-${lossStr} win chance, ${evalDeltaText})${fixClause}`
        : `${reasonClause}（胜率 -${lossStr}，评分 ${evalDeltaText}）${fixClause}`;
    } else {
      // Blunder
      const mateSwing = analyzedMove.mateAfterWhite !== undefined && analyzedMove.mateAfterWhite !== 0;
      const reasonClause = mateSwing
        ? isEn
          ? 'Critical blunder — walks into a forced checkmate sequence or misses an immediate mating attack'
          : '致命漏着：直接陷入强制被杀或错失必杀手段'
        : landedHanging
        ? isEn
          ? `Critical blunder — hangs the ${pieceWord} on an undefended square`
          : `致命漏着：白白将${pieceWord}送至无保护的受攻格`
        : threatInfo?.captured && threatUci
        ? isEn
          ? `Critical blunder — allows ${threatInfo.readable} winning the ${pNames[threatInfo.captured.type]}`
          : `致命漏着：被对手走出 ${threatInfo.readable} 直接夺取${pNames[threatInfo.captured.type]}`
        : isEn
        ? `Critical blunder — swung the evaluation sharply (${evalDeltaText})`
        : `致命漏着：导致局势急转直下（评分 ${evalDeltaText}）`;
      const fixClause = bestAlt
        ? isEn
          ? ` (-${lossStr} win chance). Engine strongly recommended ${bestAlt}.`
          : `（胜率暴跌 ${lossStr}）。引擎强烈建议改走 ${bestAlt}。`
        : isEn
        ? ` (-${lossStr} win chance).`
        : `（胜率暴跌 ${lossStr}）。`;
      explanation = `${reasonClause}${fixClause}`;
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
