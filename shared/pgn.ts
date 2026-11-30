// PGN export for games played in this app.
//
// The stored record keeps moves as UCI (e2e4), which is compact and enough to
// replay a game but useless to a human or to most chess tools. chess.js is already
// a dependency (the board uses it), so the conversion to SAN and the header block
// reuse it instead of hand-rolling move legality — the part that is easy to get
// subtly wrong.
import { Chess } from 'chess.js';
import { parseSiteMatchPayload } from './week.ts';
import type { SiteMatchRow } from './week.ts';

export interface PgnOptions {
  event?: string;
  site?: string;
  /** Label used for the engine side, e.g. "Engine (1200)". */
  engineLabel?: (elo: number | null) => string;
}

export type PgnResult = '1-0' | '0-1' | '1/2-1/2';

/** Maps a player-perspective result onto the white/black result token PGN expects. */
export function pgnResult(result: string, playerColor: 'w' | 'b'): PgnResult {
  if (result === 'draw') return '1/2-1/2';
  const playerWon = result === 'win';
  const playerIsWhite = playerColor === 'w';
  return playerWon === playerIsWhite ? '1-0' : '0-1';
}

function pgnDate(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}.${pad(date.getUTCMonth() + 1)}.${pad(date.getUTCDate())}`;
}

function defaultEngineLabel(elo: number | null): string {
  return elo === null ? 'SurvivalOS Engine' : `SurvivalOS Engine (${elo})`;
}

export interface SiteGameForPgn {
  timestamp: number;
  playerColor: 'w' | 'b';
  result: string;
  aiElo: number | null;
  payload: ReturnType<typeof parseSiteMatchPayload>;
}

/**
 * Returns one PGN game, or null when the stored moves cannot be replayed.
 *
 * Returning null instead of throwing matters: one corrupt record from months ago
 * must not make the whole export fail. The caller skips it and keeps the rest.
 */
export function gameToPgn(game: SiteGameForPgn, options: PgnOptions = {}): string | null {
  const chess = new Chess();

  for (const uci of game.payload.uciMoves) {
    if (typeof uci !== 'string' || uci.length < 4) return null;
    try {
      chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci.length > 4 ? { promotion: uci[4] } : {}),
      });
    } catch {
      return null;
    }
  }

  const engine = options.engineLabel ?? defaultEngineLabel;
  const result = pgnResult(game.result, game.playerColor);

  chess.setHeader('Event', options.event ?? 'SurvivalOS Wizard Chess');
  chess.setHeader('Site', options.site ?? 'chess.survivalos.app');
  chess.setHeader('Date', pgnDate(game.timestamp));
  chess.setHeader('Round', '-');
  chess.setHeader('White', game.playerColor === 'w' ? 'Player' : engine(game.aiElo));
  chess.setHeader('Black', game.playerColor === 'b' ? 'Player' : engine(game.aiElo));
  chess.setHeader('Result', result);
  chess.setHeader('TimeControl', game.payload.timeControl);
  if (game.payload.termination) chess.setHeader('Termination', game.payload.termination);

  return chess.pgn();
}

/** Converts stored rows into one multi-game PGN document. */
export function rowsToPgn(rows: SiteMatchRow[], options: PgnOptions = {}): string {
  const games: string[] = [];

  for (const row of rows) {
    const pgn = gameToPgn(
      {
        timestamp: Number(row.timestamp),
        playerColor: row.player_color === 'b' ? 'b' : 'w',
        result: String(row.result),
        aiElo: row.ai_elo === null ? null : Number(row.ai_elo),
        payload: parseSiteMatchPayload(row.payload_json),
      },
      options,
    );
    if (pgn) games.push(pgn);
  }

  return games.join('\n\n');
}
