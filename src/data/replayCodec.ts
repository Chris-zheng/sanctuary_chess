import { Chess } from 'chess.js';
import type { MatchRecord } from './matchRecords.ts';
import { detectOpeningName } from '../ai/trainingData.ts';

const STANDARD_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export interface ReplayFileEnvelope {
  format: 'grand-sanctum-replay';
  version: 1;
  exportedAt: number;
  match: MatchRecord;
}

export type ParseReplayResult =
  | { ok: true; record: MatchRecord }
  | { ok: false; error: string };

function formatPgnDate(ts: number): string {
  const d = new Date(Number.isFinite(ts) ? ts : Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}.${m}.${day}`;
}

function escapePgnTag(val: string): string {
  return String(val || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ');
}

function computePgnResultTag(match: MatchRecord): '1-0' | '0-1' | '1/2-1/2' | '*' {
  if (match.termination === 'saved') return '*';
  if (match.result === 'draw') return '1/2-1/2';
  const whiteWon =
    match.winnerColor === 'w' ||
    (match.winnerColor == null &&
      ((match.playerColor === 'w' && match.result === 'win') ||
        (match.playerColor === 'b' && match.result === 'loss')));
  return whiteWon ? '1-0' : '0-1';
}

/**
 * Generates a standard chess PGN string with full headers and SAN move text
 * from any saved or completed MatchRecord.
 */
export function buildPgnFromMatch(match: MatchRecord): string {
  const startFen = (match.startFen || '').trim() || STANDARD_START_FEN;
  const isCustomFen = startFen !== STANDARD_START_FEN;
  const pgnResult = computePgnResultTag(match);
  const whiteName =
    match.playerColor === 'w' ? 'Player' : `Stockfish (${match.aiEloLabel || match.aiElo})`;
  const blackName =
    match.playerColor === 'b' ? 'Player' : `Stockfish (${match.aiEloLabel || match.aiElo})`;

  const chess = new Chess();
  try {
    if (isCustomFen) chess.load(startFen);
  } catch {
    chess.reset();
  }

  const sanMoves: string[] = [];
  for (let i = 0; i < (match.uciMoves || []).length; i++) {
    const uci = String(match.uciMoves[i] || '').trim().toLowerCase();
    if (uci.length < 4) break;
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length >= 5 ? uci[4] : undefined;
    try {
      const played = chess.move({ from, to, promotion });
      if (played?.san) {
        sanMoves.push(played.san);
      } else if (match.displayMoves?.[i]) {
        sanMoves.push(match.displayMoves[i]);
      } else {
        break;
      }
    } catch {
      if (match.displayMoves?.[i]) {
        sanMoves.push(match.displayMoves[i]);
      }
      break;
    }
  }

  const startTurn = startFen.split(' ')[1] === 'b' ? 'b' : 'w';
  const startFullMove = Math.max(1, parseInt(startFen.split(' ')[5] || '1', 10) || 1);

  const tokens: string[] = [];
  let moveNum = startFullMove;
  let sideToMove: 'w' | 'b' = startTurn;

  for (let i = 0; i < sanMoves.length; i++) {
    if (sideToMove === 'w') {
      tokens.push(`${moveNum}. ${sanMoves[i]}`);
      sideToMove = 'b';
    } else {
      if (i === 0) {
        tokens.push(`${moveNum}... ${sanMoves[i]}`);
      } else {
        tokens.push(sanMoves[i]);
      }
      sideToMove = 'w';
      moveNum++;
    }
  }
  tokens.push(pgnResult);

  const headers: string[] = [
    `[Event "${escapePgnTag(match.savedLabel || match.trainingModeName || 'Grand Sanctum Match')}"]`,
    `[Site "Grand Sanctum Chess"]`,
    `[Date "${formatPgnDate(match.timestamp)}"]`,
    `[Round "-"]`,
    `[White "${escapePgnTag(whiteName)}"]`,
    `[Black "${escapePgnTag(blackName)}"]`,
    `[Result "${pgnResult}"]`,
    `[TimeControl "${escapePgnTag(match.timeControlId || 'none')}"]`,
  ];

  if (match.openingName) {
    headers.push(`[Opening "${escapePgnTag(match.openingName)}"]`);
  }
  if (match.termination) {
    headers.push(`[Termination "${escapePgnTag(match.termination)}"]`);
  }
  if (isCustomFen) {
    headers.push(`[SetUp "1"]`);
    headers.push(`[FEN "${escapePgnTag(startFen)}"]`);
  }

  // Wrap move text neatly around 80 characters per line
  const moveLines: string[] = [];
  let currentLine = '';
  for (const tok of tokens) {
    if (!currentLine) {
      currentLine = tok;
    } else if (currentLine.length + 1 + tok.length > 80) {
      moveLines.push(currentLine);
      currentLine = tok;
    } else {
      currentLine += ' ' + tok;
    }
  }
  if (currentLine) moveLines.push(currentLine);

  return `${headers.join('\n')}\n\n${moveLines.join('\n')}\n`;
}

export function serializeReplayJson(match: MatchRecord): string {
  const payload: ReplayFileEnvelope = {
    format: 'grand-sanctum-replay',
    version: 1,
    exportedAt: Date.now(),
    match,
  };
  return JSON.stringify(payload, null, 2);
}

function normalizeImportedRecord(raw: Partial<MatchRecord>): MatchRecord | null {
  if (!raw || !Array.isArray(raw.uciMoves) || raw.uciMoves.length === 0) return null;
  const startFen = typeof raw.startFen === 'string' && raw.startFen.trim() ? raw.startFen.trim() : STANDARD_START_FEN;
  const chess = new Chess();
  try {
    if (startFen !== STANDARD_START_FEN) chess.load(startFen);
  } catch {
    return null;
  }

  const validUci: string[] = [];
  const validSan: string[] = [];
  for (const rawUci of raw.uciMoves) {
    const u = String(rawUci || '').trim().toLowerCase();
    if (u.length < 4) return null;
    try {
      const m = chess.move({
        from: u.slice(0, 2),
        to: u.slice(2, 4),
        promotion: u.length >= 5 ? u[4] : undefined,
      });
      if (!m) return null;
      validUci.push(`${m.from}${m.to}${m.promotion || ''}`);
      validSan.push(m.san);
    } catch {
      return null;
    }
  }

  const playerColor: 'w' | 'b' = raw.playerColor === 'b' ? 'b' : 'w';
  const result: 'win' | 'loss' | 'draw' =
    raw.result === 'win' || raw.result === 'loss' || raw.result === 'draw' ? raw.result : 'draw';
  const validTerms = new Set(['checkmate', 'timeout', 'resign', 'stalemate', 'saved']);
  const termination = (validTerms.has(String(raw.termination)) ? raw.termination : 'saved') as MatchRecord['termination'];

  return {
    id: `imp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: typeof raw.timestamp === 'number' && Number.isFinite(raw.timestamp) ? raw.timestamp : Date.now(),
    playerColor,
    aiElo: typeof raw.aiElo === 'number' && Number.isFinite(raw.aiElo) ? raw.aiElo : 1200,
    aiEloLabel: typeof raw.aiEloLabel === 'string' && raw.aiEloLabel ? raw.aiEloLabel : String(raw.aiElo || 1200),
    trainingMode: typeof raw.trainingMode === 'string' && raw.trainingMode ? raw.trainingMode : 'balanced',
    trainingModeName: typeof raw.trainingModeName === 'string' && raw.trainingModeName ? raw.trainingModeName : '导入复盘',
    trainingGoal: raw.trainingGoal,
    trainingGoalName: raw.trainingGoalName,
    timeControlId: typeof raw.timeControlId === 'string' && raw.timeControlId ? raw.timeControlId : 'none',
    timeControlLabel: typeof raw.timeControlLabel === 'string' && raw.timeControlLabel ? raw.timeControlLabel : '无计时',
    result,
    winnerColor: raw.winnerColor === 'w' || raw.winnerColor === 'b' ? raw.winnerColor : null,
    termination,
    movesCount: validUci.length,
    uciMoves: validUci,
    displayMoves: validSan,
    startFen,
    openingName: raw.openingName || detectOpeningName(validUci) || null,
    themeId: typeof raw.themeId === 'string' && raw.themeId ? raw.themeId : 'marble',
    newBadges: [],
    savedLabel: typeof raw.savedLabel === 'string' ? raw.savedLabel : undefined,
    analysis: raw.analysis,
  };
}

/**
 * Parses either a Grand Sanctum JSON replay file or a standard PGN file
 * into a validated MatchRecord ready to save into Match History and review.
 */
export function parseImportedReplay(rawText: string, filename = ''): ParseReplayResult {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Replay file is empty.' };
  }

  // 1. Try JSON replay envelope or direct MatchRecord
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const candidate =
        parsed && parsed.format === 'grand-sanctum-replay' && parsed.match ? parsed.match : parsed;
      const normalized = normalizeImportedRecord(candidate);
      if (!normalized) {
        return { ok: false, error: 'Invalid replay JSON: missing or illegal moves.' };
      }
      return { ok: true, record: normalized };
    } catch {
      return { ok: false, error: 'Malformed JSON replay file.' };
    }
  }

  // 2. Parse standard PGN text via chess.js
  try {
    const chess = new Chess();
    chess.loadPgn(trimmed);
    const verboseMoves = chess.history({ verbose: true });
    if (!verboseMoves || verboseMoves.length === 0) {
      return { ok: false, error: 'No valid chess moves found in PGN.' };
    }
    const headers = chess.getHeaders ? chess.getHeaders() : {};
    const fenHeader = (headers.FEN || '').trim();
    const startFen = fenHeader || STANDARD_START_FEN;

    const uciMoves = verboseMoves.map((m) => `${m.from}${m.to}${m.promotion || ''}`);
    const displayMoves = verboseMoves.map((m) => m.san);

    const whiteTag = String(headers.White || '');
    const blackTag = String(headers.Black || '');
    const playerColor: 'w' | 'b' =
      /player|you/i.test(blackTag) && !/player|you/i.test(whiteTag) ? 'b' : 'w';

    const resTag = String(headers.Result || '*').trim();
    let winnerColor: 'w' | 'b' | null = null;
    let result: 'win' | 'loss' | 'draw' = 'draw';
    let termination: MatchRecord['termination'] = 'saved';

    if (resTag === '1-0') {
      winnerColor = 'w';
      result = playerColor === 'w' ? 'win' : 'loss';
      termination = chess.isCheckmate() ? 'checkmate' : 'resign';
    } else if (resTag === '0-1') {
      winnerColor = 'b';
      result = playerColor === 'b' ? 'win' : 'loss';
      termination = chess.isCheckmate() ? 'checkmate' : 'resign';
    } else if (resTag === '1/2-1/2') {
      winnerColor = null;
      result = 'draw';
      termination = 'stalemate';
    } else {
      winnerColor = null;
      result = 'draw';
      termination = 'saved';
    }

    const oppTag = playerColor === 'w' ? blackTag : whiteTag;
    const eloMatch = oppTag.match(/(\d{3,4})/);
    const aiElo = eloMatch ? Math.max(400, Math.min(3200, Number(eloMatch[1]))) : 1200;

    const openingName = (headers.Opening || '').trim() || detectOpeningName(uciMoves) || null;
    const cleanFilename = filename.replace(/\.(pgn|json)$/i, '').trim();
    const savedLabel = (headers.Event && headers.Event !== '?' ? headers.Event : cleanFilename) || undefined;

    return {
      ok: true,
      record: {
        id: `pgn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        playerColor,
        aiElo,
        aiEloLabel: String(aiElo),
        trainingMode: 'balanced',
        trainingModeName: 'PGN 复盘',
        timeControlId: (headers.TimeControl && headers.TimeControl !== '?' ? headers.TimeControl : 'none'),
        timeControlLabel: headers.TimeControl && headers.TimeControl !== '?' ? headers.TimeControl : '无计时',
        result,
        winnerColor,
        termination,
        movesCount: uciMoves.length,
        uciMoves,
        displayMoves,
        startFen,
        openingName,
        themeId: 'marble',
        newBadges: [],
        savedLabel,
      },
    };
  } catch {
    return { ok: false, error: 'Could not parse PGN file. Please check the move notation.' };
  }
}

export function buildReplayFilename(match: MatchRecord, ext: 'pgn' | 'json'): string {
  const datePart = formatPgnDate(match.timestamp).replace(/\./g, '-');
  const slug = (match.openingName || match.savedLabel || `elo-${match.aiElo}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `wizard-chess-${datePart}${slug ? `-${slug}` : ''}.${ext}`;
}

export function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
