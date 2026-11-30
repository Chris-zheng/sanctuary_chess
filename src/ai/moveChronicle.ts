// Calm, Neutral, Factual Move Chronicle Generator (Bilingual zh / en)
// STRICT DESIGN RULE:
// - Never use excited, triumphant, anxious, or discouraged language.
// - Never hint at tactics, best moves, blunders, mistakes, captures-to-come, or positional advantage.
// - Describe ONLY objective, factual board events in a composed chess-arbiter voice.

import { type Locale, PIECE_LABEL, localizeOpeningName } from '../i18n/locale';

export type ChronicleMode = 'off' | 'key' | 'all';

const CHRONICLE_MODE_KEY = 'wizard_chess_chronicle_mode';

export function getStoredChronicleMode(): ChronicleMode {
  try {
    const saved = localStorage.getItem(CHRONICLE_MODE_KEY);
    if (saved === 'off' || saved === 'key' || saved === 'all') return saved;
  } catch {
    // ignore
  }
  return 'key';
}

export function setStoredChronicleMode(mode: ChronicleMode): void {
  try {
    localStorage.setItem(CHRONICLE_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

export interface MoveChronicleEvent {
  side: 'w' | 'b';
  pieceType: 'pawn' | 'rook' | 'knight' | 'bishop' | 'queen' | 'king';
  fromSq: string;
  toSq: string;
  capturedType?: 'pawn' | 'rook' | 'knight' | 'bishop' | 'queen' | 'king' | null;
  isCastleKingside?: boolean;
  isCastleQueenside?: boolean;
  isPromotion?: boolean;
  givesCheck?: boolean;
  isCheckmate?: boolean;
  isStalemate?: boolean;
  newlyDetectedOpening?: string | null;
  enteredEndgame?: boolean;
}

export interface MoveChronicleOutput {
  text: string;
  isKeyEvent: boolean;
}

const VERB_ZH: Record<MoveChronicleEvent['pieceType'], string> = {
  pawn: '推进至',
  knight: '移至',
  bishop: '落位于',
  rook: '移至',
  queen: '移至',
  king: '移至',
};

const VERB_EN: Record<MoveChronicleEvent['pieceType'], string> = {
  pawn: 'advances to',
  knight: 'moves to',
  bishop: 'moves to',
  rook: 'moves to',
  queen: 'moves to',
  king: 'steps to',
};

export function buildNeutralMoveChronicle(
  ev: MoveChronicleEvent,
  locale: Locale
): MoveChronicleOutput {
  const isEn = locale === 'en';
  const dict = PIECE_LABEL[locale];
  const sideName = isEn ? (ev.side === 'w' ? 'White' : 'Black') : ev.side === 'w' ? '白方' : '黑方';
  const sideShort = dict[ev.side];
  const oppShort = dict[ev.side === 'w' ? 'b' : 'w'];
  const pieceName = dict[ev.pieceType];
  const pieceFull = isEn ? `${sideShort} ${pieceName.toLowerCase()}` : `${sideShort}${pieceName}`;

  const isKeyEvent = Boolean(
    ev.capturedType ||
      ev.isCastleKingside ||
      ev.isCastleQueenside ||
      ev.isPromotion ||
      ev.givesCheck ||
      ev.isCheckmate ||
      ev.isStalemate ||
      ev.newlyDetectedOpening ||
      ev.enteredEndgame
  );

  const openingLabel = ev.newlyDetectedOpening
    ? localizeOpeningName(ev.newlyDetectedOpening, locale)
    : null;

  let base = '';

  if (ev.isCastleKingside) {
    base = isEn ? `${sideName} castles kingside` : `${sideName}完成王翼易位`;
  } else if (ev.isCastleQueenside) {
    base = isEn ? `${sideName} castles queenside` : `${sideName}完成翼侧长易位`;
  } else if (ev.isPromotion) {
    if (ev.capturedType) {
      const capName = dict[ev.capturedType];
      base = isEn
        ? `${pieceFull} captures on ${ev.toSq} and promotes to a queen`
        : `${pieceFull}于 ${ev.toSq} 吃下${oppShort}${capName}，升变为后`;
    } else {
      base = isEn
        ? `${pieceFull} reaches ${ev.toSq} and promotes to a queen`
        : `${pieceFull}抵达 ${ev.toSq}，升变为后`;
    }
  } else if (ev.capturedType) {
    const capName = dict[ev.capturedType];
    base = isEn
      ? `${pieceFull} captures the ${oppShort.toLowerCase()} ${capName.toLowerCase()} on ${ev.toSq}`
      : `${pieceFull}于 ${ev.toSq} 吃下${oppShort}${capName}`;
  } else {
    base = isEn
      ? `${pieceFull} ${VERB_EN[ev.pieceType]} ${ev.toSq}`
      : `${pieceFull}${VERB_ZH[ev.pieceType]} ${ev.toSq}`;
  }

  // Objective state suffixes (strictly factual, zero emotional tone or future hints)
  const suffixes: string[] = [];
  if (ev.isCheckmate) {
    suffixes.push(isEn ? 'checkmate' : '构成将杀');
  } else if (ev.isStalemate) {
    suffixes.push(isEn ? 'stalemate' : '形成逼和');
  } else if (ev.givesCheck) {
    suffixes.push(isEn ? 'check' : '形成将军');
  }

  if (openingLabel && !ev.isCheckmate && !ev.isStalemate) {
    suffixes.push(isEn ? openingLabel : `局面进入${openingLabel}`);
  } else if (ev.enteredEndgame && !ev.isCheckmate && !ev.isStalemate) {
    suffixes.push(isEn ? 'entering the endgame phase' : '棋局步入残局阶段');
  }

  const text =
    suffixes.length > 0
      ? isEn
        ? `${base} · ${suffixes.join(' · ')}.`
        : `${base}，${suffixes.join('，')}。`
      : isEn
      ? `${base}.`
      : `${base}。`;

  return { text, isKeyEvent };
}
