// Browser Web Worker Stockfish UCI Agent with ELO Calibration (400–3500+), Training Modes & Opening Training Goals
// Type-only members must be marked as such: under isolatedModules they are erased,
// and a plain import of a type fails at runtime in Node (which the tests rely on).
import type { TrainingGoalId, TrainingModeId } from './trainingData.ts';
import {
  getEloPreset,
  getTrainingGoal,
  getTrainingMode,
  pickBookMove,
} from './trainingData.ts';

export interface BoardCell {
  type: 'pawn' | 'rook' | 'knight' | 'bishop' | 'queen' | 'king';
  color: 'w' | 'b';
  hasMoved?: boolean;
}

export interface LegalMove {
  fromR: number;
  fromC: number;
  toR: number;
  toC: number;
  castle?: boolean;
}

export interface PvCandidate {
  multipv: number;
  uci: string;
  cp: number; // centipawns from side-to-move perspective
  isMate: boolean;
  mateIn?: number;
  pvLen: number;
  depth?: number;
}

const FILES = 'abcdefgh';
const PIECE_TO_FEN: Record<string, string> = {
  pawn: 'p',
  knight: 'n',
  bishop: 'b',
  rook: 'r',
  queen: 'q',
  king: 'k',
};

const PIECE_VAL: Record<string, number> = {
  pawn: 100,
  knight: 320,
  bishop: 330,
  rook: 500,
  queen: 900,
  king: 20000,
};

export function moveToUci(fromR: number, fromC: number, toR: number, toC: number, promo?: string): string {
  const fromSq = `${FILES[fromC]}${8 - fromR}`;
  const toSq = `${FILES[toC]}${8 - toR}`;
  return `${fromSq}${toSq}${promo || ''}`;
}

export function uciToCoords(uci: string): { fromR: number; fromC: number; toR: number; toC: number; promo?: string } | null {
  if (!uci || uci.length < 4) return null;
  const fromC = FILES.indexOf(uci[0]);
  const fromR = 8 - parseInt(uci[1], 10);
  const toC = FILES.indexOf(uci[2]);
  const toR = 8 - parseInt(uci[3], 10);
  if (fromC < 0 || fromC > 7 || toC < 0 || toC > 7 || fromR < 0 || fromR > 7 || toR < 0 || toR > 7) {
    return null;
  }
  return {
    fromR,
    fromC,
    toR,
    toC,
    promo: uci.length >= 5 ? uci[4] : undefined,
  };
}

export function boardToFen(
  boardState: (BoardCell | null)[][],
  turn: 'w' | 'b',
  fullMoveNumber = 1
): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    let rowStr = '';
    for (let c = 0; c < 8; c++) {
      const cell = boardState[r]?.[c];
      if (!cell) {
        empty++;
      } else {
        if (empty > 0) {
          rowStr += String(empty);
          empty = 0;
        }
        const ch = PIECE_TO_FEN[cell.type] || 'p';
        rowStr += cell.color === 'w' ? ch.toUpperCase() : ch;
      }
    }
    if (empty > 0) rowStr += String(empty);
    rows.push(rowStr);
  }

  // Castling availability based on piece positions and hasMoved
  let castling = '';
  const wk = boardState[7]?.[4];
  const wrK = boardState[7]?.[7];
  const wrQ = boardState[7]?.[0];
  if (wk && wk.type === 'king' && wk.color === 'w' && !wk.hasMoved) {
    if (wrK && wrK.type === 'rook' && wrK.color === 'w' && !wrK.hasMoved) castling += 'K';
    if (wrQ && wrQ.type === 'rook' && wrQ.color === 'w' && !wrQ.hasMoved) castling += 'Q';
  }
  const bk = boardState[0]?.[4];
  const brK = boardState[0]?.[7];
  const brQ = boardState[0]?.[0];
  if (bk && bk.type === 'king' && bk.color === 'b' && !bk.hasMoved) {
    if (brK && brK.type === 'rook' && brK.color === 'b' && !brK.hasMoved) castling += 'k';
    if (brQ && brQ.type === 'rook' && brQ.color === 'b' && !brQ.hasMoved) castling += 'q';
  }
  if (!castling) castling = '-';

  return `${rows.join('/')} ${turn} ${castling} - 0 ${Math.max(1, fullMoveNumber)}`;
}

export class StockfishAgent {
  private worker: Worker | null = null;
  private ready = false;
  private initPromise: Promise<boolean> | null = null;
  private activeSearchCancel: (() => void) | null = null;
  private requestSeq = 0;
  private usingWasm = false;
  private lastSearchElo: number | null = null;
  private needsHashClear = true;

  // Dedicated secondary worker strictly for lightweight (~100ms) Live Eval Bar queries
  // so background evaluations never interrupt or cancel an active AI opponent search.
  private evalWorker: Worker | null = null;
  private evalReady = false;
  private evalInitPromise: Promise<boolean> | null = null;
  private evalCancel: (() => void) | null = null;
  private evalSeq = 0;

  public isReady(): boolean {
    return this.ready;
  }

  /**
   * Called when user changes ELO mid-session or mid-game:
   * cancels any stale search and guarantees Stockfish Hash is cleared so deeper TT entries
   * from a higher ELO can never leak into a lower ELO search.
   */
  public notifyEloChanged(nextElo: number) {
    const normalized = getEloPreset(nextElo).elo;
    if (this.lastSearchElo !== normalized) {
      this.needsHashClear = true;
      this.lastSearchElo = normalized;
    }
    this.cancelActiveSearch();
  }

  public notifyNewGame(elo?: number) {
    this.needsHashClear = true;
    if (typeof elo === 'number') {
      this.lastSearchElo = getEloPreset(elo).elo;
    }
    this.cancelActiveSearch();
  }

  public init(): Promise<boolean> {
    if (this.ready) return Promise.resolve(true);
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.bootWorker('/stockfish/stockfish.wasm.js', true).then((ok) => {
      if (ok) {
        this.usingWasm = true;
        return true;
      }
      return this.bootWorker('/stockfish/stockfish.js', false);
    });

    return this.initPromise;
  }

  private initEvalWorker(): Promise<boolean> {
    if (this.evalReady && this.evalWorker) return Promise.resolve(true);
    if (this.evalInitPromise) return this.evalInitPromise;

    const bootSecondary = (url: string, isWasm: boolean): Promise<boolean> =>
      new Promise((resolve) => {
        if (typeof Worker === 'undefined') {
          resolve(false);
          return;
        }
        let settled = false;
        let w: Worker | null = null;
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!ok && w) {
            try {
              w.terminate();
            } catch {
              // ignore
            }
            w = null;
          } else if (ok && w) {
            this.evalWorker = w;
            this.evalReady = true;
          }
          resolve(ok);
        };
        const timer = setTimeout(() => done(false), isWasm ? 3500 : 5000);
        try {
          w = new Worker(url);
          w.onerror = () => done(false);
          w.onmessage = (ev) => {
            const line = typeof ev.data === 'string' ? ev.data : '';
            if (line.includes('uciok')) {
              w?.postMessage('isready');
            } else if (line.includes('readyok')) {
              done(true);
            }
          };
          w.postMessage('uci');
        } catch {
          done(false);
        }
      });

    this.evalInitPromise = bootSecondary('/stockfish/stockfish.wasm.js', true).then((ok) => {
      if (ok) return true;
      return bootSecondary('/stockfish/stockfish.js', false);
    });
    return this.evalInitPromise;
  }

  public cancelLiveEval() {
    this.evalSeq++;
    if (this.evalCancel) {
      this.evalCancel();
      this.evalCancel = null;
    }
    if (this.evalWorker && this.evalReady) {
      try {
        this.evalWorker.postMessage('stop');
      } catch {
        // ignore
      }
    }
  }

  /**
   * Lightweight (~100-220ms) asynchronous board evaluation running on a dedicated secondary worker.
   * Returns score + bestMove + PV line from the side-to-move perspective (caller flips for White perspective).
   */
  public async evaluatePositionLive(
    fen: string,
    depth = 8,
    movetimeMs = 100
  ): Promise<{ cp: number; isMate: boolean; mateIn?: number; bestMove?: string; pv?: string[] } | null> {
    const ok = await this.initEvalWorker();
    if (!ok || !this.evalWorker) return null;

    this.cancelLiveEval();
    const mySeq = ++this.evalSeq;
    const w = this.evalWorker;

    return new Promise((resolve) => {
      let latest: {
        cp: number;
        isMate: boolean;
        mateIn?: number;
        bestMove?: string;
        pv?: string[];
      } | null = null;
      let fallbackBestMove: string | undefined;
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(safetyTimer);
        if (this.evalCancel === finish) {
          this.evalCancel = null;
        }
        w.onmessage = null;
        if (mySeq !== this.evalSeq) {
          resolve(null);
          return;
        }
        if (latest) {
          if (!latest.bestMove && fallbackBestMove) {
            latest.bestMove = fallbackBestMove;
          }
          resolve(latest);
        } else if (fallbackBestMove) {
          resolve({ cp: 0, isMate: false, bestMove: fallbackBestMove, pv: [fallbackBestMove] });
        } else {
          resolve(null);
        }
      };

      this.evalCancel = finish;
      const safetyTimer = setTimeout(() => {
        try {
          w.postMessage('stop');
        } catch {
          // ignore
        }
        finish();
      }, Math.max(1000, movetimeMs + 800));

      w.onmessage = (ev) => {
        if (mySeq !== this.evalSeq) {
          finish();
          return;
        }
        const line = typeof ev.data === 'string' ? ev.data : '';
        if (!line) return;

        if (line.startsWith('info ') && line.includes(' score ')) {
          const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
          const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
          const pvMatch = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?(?:\s+[a-h][1-8][a-h][1-8][qrbn]?)*)/);
          const pvMoves = pvMatch ? pvMatch[1].trim().split(/\s+/).slice(0, 6) : undefined;
          const pvFirst = pvMoves?.[0];

          if (mateMatch) {
            const mateIn = parseInt(mateMatch[1], 10);
            latest = {
              cp: mateIn > 0 ? 10000 - mateIn * 10 : -10000 - mateIn * 10,
              isMate: true,
              mateIn,
              bestMove: pvFirst || latest?.bestMove,
              pv: pvMoves || latest?.pv,
            };
          } else if (cpMatch) {
            latest = {
              cp: parseInt(cpMatch[1], 10),
              isMate: false,
              bestMove: pvFirst || latest?.bestMove,
              pv: pvMoves || latest?.pv,
            };
          }
        } else if (line.startsWith('bestmove ')) {
          const bm = line.split(/\s+/)[1];
          if (bm && bm !== '(none)') {
            fallbackBestMove = bm;
          }
          finish();
        }
      };

      w.postMessage('setoption name Skill Level value 20');
      w.postMessage('setoption name MultiPV value 1');
      w.postMessage(`position fen ${fen}`);
      w.postMessage(`go depth ${depth} movetime ${movetimeMs}`);
    });
  }

  /**
   * Secondary-worker MultiPV analysis for Live Guided Sparring pre-move caching.
   * Never interrupts the primary AI opponent search worker.
   */
  public async evaluatePositionMultiPv(
    fen: string,
    depth = 10,
    movetimeMs = 240,
    multiPv = 3
  ): Promise<Array<{ multipv: number; uci: string; cp: number; isMate: boolean; mateIn?: number; pv: string[] }> | null> {
    const ok = await this.initEvalWorker();
    if (!ok || !this.evalWorker) return null;

    this.cancelLiveEval();
    const mySeq = ++this.evalSeq;
    const w = this.evalWorker;
    const pvCount = Math.max(1, Math.min(5, Math.round(multiPv)));

    return new Promise((resolve) => {
      const byPv = new Map<
        number,
        { multipv: number; uci: string; cp: number; isMate: boolean; mateIn?: number; pv: string[] }
      >();
      let fallbackBestMove: string | undefined;
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(safetyTimer);
        if (this.evalCancel === finish) {
          this.evalCancel = null;
        }
        w.onmessage = null;
        if (mySeq !== this.evalSeq) {
          resolve(null);
          return;
        }
        const list = [...byPv.values()].sort((a, b) => a.multipv - b.multipv);
        if (list.length > 0) {
          resolve(list);
        } else if (fallbackBestMove) {
          resolve([{ multipv: 1, uci: fallbackBestMove, cp: 0, isMate: false, pv: [fallbackBestMove] }]);
        } else {
          resolve(null);
        }
      };

      this.evalCancel = finish;
      const safetyTimer = setTimeout(() => {
        try {
          w.postMessage('stop');
        } catch {
          // ignore
        }
        finish();
      }, Math.max(1200, movetimeMs + 900));

      w.onmessage = (ev) => {
        if (mySeq !== this.evalSeq) {
          finish();
          return;
        }
        const line = typeof ev.data === 'string' ? ev.data : '';
        if (!line) return;

        if (line.startsWith('info ') && line.includes(' score ') && line.includes(' pv ')) {
          const mpvMatch = line.match(/\bmultipv\s+(\d+)/);
          const idx = mpvMatch ? parseInt(mpvMatch[1], 10) : 1;
          const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
          const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
          const pvMatch = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?(?:\s+[a-h][1-8][a-h][1-8][qrbn]?)*)/);
          const pvMoves = pvMatch ? pvMatch[1].trim().split(/\s+/).slice(0, 6) : [];
          const uci = pvMoves[0];
          if (!uci) return;

          if (mateMatch) {
            const mateIn = parseInt(mateMatch[1], 10);
            byPv.set(idx, {
              multipv: idx,
              uci,
              cp: mateIn > 0 ? 10000 - mateIn * 10 : -10000 - mateIn * 10,
              isMate: true,
              mateIn,
              pv: pvMoves,
            });
          } else if (cpMatch) {
            byPv.set(idx, {
              multipv: idx,
              uci,
              cp: parseInt(cpMatch[1], 10),
              isMate: false,
              pv: pvMoves,
            });
          }
        } else if (line.startsWith('bestmove ')) {
          const bm = line.split(/\s+/)[1];
          if (bm && bm !== '(none)') {
            fallbackBestMove = bm;
          }
          finish();
        }
      };

      w.postMessage('setoption name Skill Level value 20');
      w.postMessage(`setoption name MultiPV value ${pvCount}`);
      w.postMessage(`position fen ${fen}`);
      w.postMessage(`go depth ${depth} movetime ${movetimeMs}`);
    });
  }

  /**
   * P1 Opponent Threat Radar (Null-Move Probe):
   * Flips side-to-move in the given FEN (clearing en-passant) to see what the
   * opponent threatens if they were allowed an immediate second turn.
   * Caller must ensure the side-to-move in `fen` is NOT currently in check.
   */
  public async evaluateNullMoveThreat(
    fen: string,
    depth = 7,
    movetimeMs = 95
  ): Promise<{ cp: number; isMate: boolean; mateIn?: number; bestMove?: string; pv?: string[] } | null> {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) return null;
    const flippedTurn = parts[1] === 'w' ? 'b' : 'w';
    const nullFen = `${parts[0]} ${flippedTurn} ${parts[2]} - ${parts[4] || '0'} ${parts[5] || '1'}`;
    return this.evaluatePositionLive(nullFen, depth, movetimeMs);
  }


  private bootWorker(url: string, isWasm: boolean): Promise<boolean> {
    return new Promise((resolve) => {
      if (typeof Worker === 'undefined') {
        resolve(false);
        return;
      }
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!ok && this.worker) {
          try {
            this.worker.terminate();
          } catch {
            // ignore
          }
          this.worker = null;
        }
        resolve(ok);
      };

      const timer = setTimeout(() => done(false), isWasm ? 3500 : 5000);

      try {
        const w = new Worker(url);
        this.worker = w;
        w.onerror = () => done(false);
        w.onmessage = (ev) => {
          const line = typeof ev.data === 'string' ? ev.data : '';
          if (line.includes('uciok')) {
            w.postMessage('isready');
          } else if (line.includes('readyok')) {
            this.ready = true;
            done(true);
          }
        };
        w.postMessage('uci');
      } catch {
        done(false);
      }
    });
  }

  public cancelActiveSearch() {
    this.requestSeq++;
    if (this.activeSearchCancel) {
      this.activeSearchCancel();
      this.activeSearchCancel = null;
    }
    if (this.worker && this.ready) {
      try {
        this.worker.postMessage('stop');
      } catch {
        // ignore
      }
    }
  }

  public async evaluatePosition(
    fen: string,
    depth = 10,
    movetimeMs = 130
  ): Promise<{ cp: number; isMate: boolean; mateIn?: number; bestMove?: string }> {
    const ok = await this.init();
    if (!ok || !this.worker) {
      return { cp: 0, isMate: false };
    }
    this.cancelActiveSearch();
    const mySeq = ++this.requestSeq;
    const { candidates, bestMove } = await this.queryStockfishMultiPv({
      fen,
      skillLevel: 20,
      contempt: 0,
      depth,
      movetimeMs: this.usingWasm ? movetimeMs : Math.round(movetimeMs * 1.25),
      multiPv: 1,
      clearHash: false,
      seq: mySeq,
    });
    // Mark hash dirty after full-strength post-game evaluation so it never leaks into low-ELO play
    this.needsHashClear = true;
    if (mySeq !== this.requestSeq || candidates.length === 0) {
      return { cp: 0, isMate: false, bestMove: bestMove || undefined };
    }
    const top = candidates[0];
    return {
      cp: top.cp,
      isMate: top.isMate,
      mateIn: top.mateIn,
      bestMove: bestMove || top.uci,
    };
  }

  public async chooseMove(params: {
    boardState: (BoardCell | null)[][];
    turn: 'w' | 'b';
    legalMoves: LegalMove[];
    uciHistory: string[];
    elo: number;
    mode: TrainingModeId;
    trainingGoal?: TrainingGoalId;
    isInCheckAfterMove?: (move: LegalMove) => boolean;
  }): Promise<LegalMove | null> {
    const { boardState, turn, legalMoves, uciHistory, elo, mode, trainingGoal, isInCheckAfterMove } = params;
    if (!legalMoves || legalMoves.length === 0) return null;
    if (legalMoves.length === 1) return legalMoves[0];

    this.cancelActiveSearch();
    const mySeq = ++this.requestSeq;

    const preset = getEloPreset(elo);
    const effectiveElo = preset.elo;
    const goalId: TrainingGoalId = trainingGoal || 'adaptive_mix';
    const goalCfg = getTrainingGoal(goalId);

    // 1. Strictly ELO-Gated Opening Book Lookup
    // Beginners (400-600) do NOT rattle off 8-move GM theory; higher ELOs follow deeper theory.
    const explicitGoal = goalId !== 'adaptive_mix';
    const effectiveMaxBookPly = explicitGoal
      ? Math.max(effectiveElo <= 500 ? 2 : effectiveElo <= 800 ? 4 : preset.maxBookPly, preset.maxBookPly)
      : preset.maxBookPly;
    const effectiveBookChance = explicitGoal
      ? Math.min(0.98, preset.bookChance + (effectiveElo <= 600 ? 0.25 : 0.14))
      : preset.bookChance;

    if (uciHistory.length < effectiveMaxBookPly && Math.random() < effectiveBookChance) {
      const bookUci = pickBookMove(uciHistory, mode, goalId);
      if (bookUci) {
        const coords = uciToCoords(bookUci);
        if (coords) {
          const matched = legalMoves.find(
            (m) =>
              m.fromR === coords.fromR &&
              m.fromC === coords.fromC &&
              m.toR === coords.toR &&
              m.toC === coords.toC
          );
          if (matched) {
            return matched;
          }
        }
      }
    }

    const ok = await this.init();
    if (mySeq !== this.requestSeq) return null;
    if (!ok || !this.worker) {
      return null; // Caller will fall back to local heuristic
    }

    const modeCfg = getTrainingMode(mode);
    const effectiveContempt = Math.max(-100, Math.min(100, modeCfg.contempt + goalCfg.contemptBias));
    const fullMoveNum = Math.floor(uciHistory.length / 2) + 1;
    const fen = boardToFen(boardState, turn, fullMoveNum);

    // Pure engine mode at 2600+ (single-PV max tactical speed & strength, honoring Stockfish bestmove directly).
    // Below 2600, query wide ELO-calibrated MultiPV so our CPL distribution spans genuine inaccuracies & blunders.
    const usePureEngineSinglePv =
      effectiveElo >= 2800 || (effectiveElo >= 2600 && mode === 'balanced');
    const effectiveMultiPv = usePureEngineSinglePv
      ? 1
      : Math.min(
          legalMoves.length,
          Math.max(preset.multiPv, mode !== 'balanced' && effectiveElo < 2600 ? 4 : 1)
        );

    // Clear Hash whenever ELO changed, new game started, or ELO < 2500 (prevents deep TT leakage!)
    const shouldClearHash =
      this.needsHashClear ||
      this.lastSearchElo !== effectiveElo ||
      effectiveElo < 2500;
    this.lastSearchElo = effectiveElo;
    this.needsHashClear = false;

    // When MultiPV > 1 (calibrated CPL sampler), run Stockfish at Skill Level 20 at the ELO's strict depth cap
    // so every candidate move's centipawn drop is accurately measured for our target-CPL sampler.
    // When MultiPV === 1 (pure engine tier 2600-3500+), pass preset.skillLevel and use native bestmove directly.
    const uciSkillLevel = effectiveMultiPv === 1 ? preset.skillLevel : 20;

    const { candidates, bestMove } = await this.queryStockfishMultiPv({
      fen,
      skillLevel: uciSkillLevel,
      contempt: effectiveContempt,
      depth: preset.depth,
      movetimeMs: this.usingWasm ? preset.movetimeMs : Math.round(preset.movetimeMs * 1.15),
      multiPv: effectiveMultiPv,
      clearHash: shouldClearHash,
      seq: mySeq,
    });

    if (mySeq !== this.requestSeq) return null;

    // Pure single-PV engine path (2600–3500+): strictly obey Stockfish's exact bestmove
    if (effectiveMultiPv === 1 && bestMove) {
      const coords = uciToCoords(bestMove);
      if (coords) {
        const directMatch = legalMoves.find(
          (m) =>
            m.fromR === coords.fromR &&
            m.fromC === coords.fromC &&
            m.toR === coords.toR &&
            m.toC === coords.toC
        );
        if (directMatch) return directMatch;
      }
    }

    if (candidates.length === 0) return null;

    return selectCalibratedCandidate({
      candidates,
      boardState,
      turn,
      legalMoves,
      elo: effectiveElo,
      mode,
      isInCheckAfterMove,
    });
  }

  private queryStockfishMultiPv(opts: {
    fen: string;
    skillLevel: number;
    contempt: number;
    depth: number;
    movetimeMs: number;
    multiPv: number;
    clearHash: boolean;
    seq: number;
  }): Promise<{ candidates: PvCandidate[]; bestMove: string | null }> {
    return new Promise((resolve) => {
      if (!this.worker) {
        resolve({ candidates: [], bestMove: null });
        return;
      }

      const w = this.worker;
      // Group PV lines by search depth so we never mix multipv 1 from depth D with multipv 8 from depth D-1
      const depthMaps = new Map<number, Map<number, PvCandidate>>();
      let bestMoveFallback: string | null = null;
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(safetyTimer);
        if (this.activeSearchCancel === cancelFn) {
          this.activeSearchCancel = null;
        }
        w.onmessage = null;

        // Pick the deepest depth that achieved full MultiPV coverage (or the deepest with the widest coverage)
        let chosenMap: Map<number, PvCandidate> | null = null;
        const sortedDepths = Array.from(depthMaps.keys()).sort((a, b) => b - a);
        for (const d of sortedDepths) {
          const m = depthMaps.get(d)!;
          if (m.size >= opts.multiPv) {
            chosenMap = m;
            break;
          }
        }
        if (!chosenMap && sortedDepths.length > 0) {
          // Fallback: pick depth with the most candidates (tie-break by higher depth)
          let bestSize = -1;
          for (const d of sortedDepths) {
            const m = depthMaps.get(d)!;
            if (m.size > bestSize) {
              bestSize = m.size;
              chosenMap = m;
            }
          }
        }

        const list = chosenMap
          ? Array.from(chosenMap.values()).sort((a, b) => a.multipv - b.multipv)
          : [];
        if (list.length === 0 && bestMoveFallback) {
          list.push({ multipv: 1, uci: bestMoveFallback, cp: 0, isMate: false, pvLen: 1 });
        }
        resolve({ candidates: list, bestMove: bestMoveFallback });
      };

      const cancelFn = () => {
        finish();
      };
      this.activeSearchCancel = cancelFn;

      const safetyTimer = setTimeout(() => {
        try {
          w.postMessage('stop');
        } catch {
          // ignore
        }
        finish();
      }, Math.max(2400, opts.movetimeMs + 2000));

      w.onmessage = (ev) => {
        if (opts.seq !== this.requestSeq) {
          finish();
          return;
        }
        const line = typeof ev.data === 'string' ? ev.data : '';
        if (!line) return;

        if (line.startsWith('info ') && line.includes(' pv ') && !line.includes(' upperbound ') && !line.includes(' lowerbound ')) {
          const depthMatch = line.match(/\bdepth\s+(\d+)/);
          const depth = depthMatch ? parseInt(depthMatch[1], 10) : 1;
          const mpvMatch = line.match(/\bmultipv\s+(\d+)/);
          const multipv = mpvMatch ? parseInt(mpvMatch[1], 10) : 1;

          const pvMatch = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)(.*)/);
          if (!pvMatch) return;
          const uci = pvMatch[1];
          const pvRest = (pvMatch[2] || '').trim();
          const pvLen = 1 + (pvRest ? pvRest.split(/\s+/).length : 0);

          let cp = 0;
          let isMate = false;
          let mateIn: number | undefined;

          const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
          const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
          if (mateMatch) {
            isMate = true;
            mateIn = parseInt(mateMatch[1], 10);
            cp = mateIn > 0 ? 10000 - mateIn * 10 : -10000 - mateIn * 10;
          } else if (cpMatch) {
            cp = parseInt(cpMatch[1], 10);
          }

          let mapAtDepth = depthMaps.get(depth);
          if (!mapAtDepth) {
            mapAtDepth = new Map<number, PvCandidate>();
            depthMaps.set(depth, mapAtDepth);
          }
          mapAtDepth.set(multipv, { multipv, uci, cp, isMate, mateIn, pvLen, depth });
        } else if (line.startsWith('bestmove ')) {
          const bm = line.split(/\s+/)[1];
          if (bm && bm !== '(none)') {
            bestMoveFallback = bm;
          }
          finish();
        }
      };

      if (opts.clearHash) {
        w.postMessage('ucinewgame');
        w.postMessage('setoption name Clear Hash');
      }
      w.postMessage(`setoption name Skill Level value ${opts.skillLevel}`);
      w.postMessage(`setoption name Contempt value ${opts.contempt}`);
      w.postMessage(`setoption name MultiPV value ${opts.multiPv}`);
      w.postMessage(`position fen ${opts.fen}`);
      w.postMessage(`go depth ${opts.depth} movetime ${opts.movetimeMs}`);
    });
  }
}

/**
 * Pure ELO-calibrated move selector over Stockfish MultiPV candidates.
 * Uses a 3-tier human/ELO centipawn-loss distribution (blunder / mistake / normal softmax)
 * so 400 ELO plays genuine beginner chess, 1200 plays club chess, 2000 plays Candidate Master,
 * and 2600–3500+ plays pure engine strength.
 */
export function selectCalibratedCandidate(params: {
  candidates: PvCandidate[];
  boardState: (BoardCell | null)[][];
  turn: 'w' | 'b';
  legalMoves: LegalMove[];
  elo: number;
  mode: TrainingModeId;
  isInCheckAfterMove?: (move: LegalMove) => boolean;
  rng?: () => number;
}): LegalMove | null {
  const { candidates, boardState, turn, legalMoves, elo, mode, isInCheckAfterMove } = params;
  const rand = params.rng || Math.random;
  const preset = getEloPreset(elo);
  const effElo = preset.elo;

  // Map PV candidates to legal move objects (deduplicated by UCI)
  const seen = new Set<string>();
  const mapped: Array<{ pv: PvCandidate; move: LegalMove }> = [];
  for (const pv of candidates) {
    if (seen.has(pv.uci)) continue;
    const coords = uciToCoords(pv.uci);
    if (!coords) continue;
    const lm = legalMoves.find(
      (m) =>
        m.fromR === coords.fromR &&
        m.fromC === coords.fromC &&
        m.toR === coords.toR &&
        m.toC === coords.toC
    );
    if (lm) {
      seen.add(pv.uci);
      mapped.push({ pv, move: lm });
    }
  }

  if (mapped.length === 0) return null;
  if (mapped.length === 1) return mapped[0].move;

  // Sort strictly by engine centipawn score descending
  mapped.sort((a, b) => b.pv.cp - a.pv.cp);
  const bestPv = mapped[0].pv;
  const bestCp = bestPv.cp;

  // Forced mate recognition scales realistically with ELO
  if (bestPv.isMate && (bestPv.mateIn ?? 99) === 1) {
    const spotMate1Prob =
      effElo >= 1000 ? 1.0 : effElo >= 800 ? 0.88 : effElo >= 600 ? 0.72 : 0.52;
    if (rand() < spotMate1Prob) {
      return mapped[0].move;
    }
  }
  if (bestPv.isMate && (bestPv.mateIn ?? 99) === 2 && effElo >= 1400) {
    const spotMate2Prob = effElo >= 1800 ? 1.0 : 0.88;
    if (rand() < spotMate2Prob) {
      return mapped[0].move;
    }
  }

  // Locate enemy king for style heuristics
  const oppColor = turn === 'w' ? 'b' : 'w';
  let oppKingR = oppColor === 'w' ? 7 : 0;
  let oppKingC = 4;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = boardState[r]?.[c];
      if (p && p.color === oppColor && p.type === 'king') {
        oppKingR = r;
        oppKingC = c;
      }
    }
  }

  // Compute style bonus (scaled down smoothly at high ELO so masters never degrade their rating)
  const styleScale =
    effElo >= 2600 ? 0.0 : effElo >= 2400 ? 0.12 : effElo >= 2000 ? 0.28 : effElo >= 1600 ? 0.55 : 0.85;

  const scored = mapped.map((item, idx) => {
    const { move, pv } = item;
    const mover = boardState[move.fromR]?.[move.fromC];
    const target = boardState[move.toR]?.[move.toC];
    const cpDrop = Math.max(0, bestCp - pv.cp);

    let styleBonus = 0;
    const givesCheck = isInCheckAfterMove ? isInCheckAfterMove(move) : false;

    if (mode === 'attack') {
      if (givesCheck) styleBonus += 40;
      if (mover) {
        const distBefore = Math.abs(move.fromR - oppKingR) + Math.abs(move.fromC - oppKingC);
        const distAfter = Math.abs(move.toR - oppKingR) + Math.abs(move.toC - oppKingC);
        if (distAfter < distBefore) styleBonus += (distBefore - distAfter) * 14;
        const forward = turn === 'w' ? move.fromR - move.toR : move.toR - move.fromR;
        if (forward > 0) styleBonus += forward * 8;
        if (mover.type === 'queen' && target?.type === 'queen') styleBonus -= 55;
      }
      if (target && target.type !== 'queen') styleBonus += 18;
    } else if (mode === 'defense') {
      if (move.castle) styleBonus += 65;
      if (mover) {
        const homeRank = turn === 'w' ? 7 : 0;
        const ownHalf = turn === 'w' ? move.toR >= 4 : move.toR <= 3;
        if (ownHalf) styleBonus += 16;
        if (mover.type === 'pawn' && Math.abs(move.toC - 4) <= 2 && Math.abs(move.toR - homeRank) <= 3) {
          styleBonus += 15;
        }
        if (target && PIECE_VAL[target.type] >= PIECE_VAL[mover.type]) {
          styleBonus += 24;
        }
      }
    } else if (mode === 'tricky') {
      if (givesCheck) styleBonus += 34;
      if (mover?.type === 'knight') styleBonus += 26;
      if (target && mover && PIECE_VAL[target.type] < PIECE_VAL[mover.type]) {
        styleBonus += 28;
      }
      if (pv.pvLen >= 5) styleBonus += 14;
      if (idx === 1 && cpDrop <= Math.max(45, preset.maxCpDrop * 0.5)) {
        styleBonus += 22;
      }
    } else if (mode === 'endgame') {
      if (target) {
        if (target.type === 'queen') styleBonus += 80;
        else if (target.type === 'rook') styleBonus += 42;
        else styleBonus += 24;
      }
      if (mover?.type === 'pawn') {
        const advance = turn === 'w' ? 6 - move.toR : move.toR - 1;
        styleBonus += advance * 9;
      }
      if (mover?.type === 'king') {
        const centerDist = Math.abs(3.5 - move.toR) + Math.abs(3.5 - move.toC);
        styleBonus += (7 - centerDist) * 8;
      }
    }

    const allowsImmediateMate = pv.isMate && (pv.mateIn ?? 0) < 0 && Math.abs(pv.mateIn ?? 0) === 1;

    return {
      move,
      cp: pv.cp,
      cpDrop,
      allowsImmediateMate,
      styleBonus: styleBonus * styleScale,
      effectiveScore: pv.cp + styleBonus * styleScale,
    };
  });

  // At 2600+ GM/engine levels, play strictly optimal move within preset tolerance
  if (effElo >= 2600) {
    const topPool = scored.filter((s) => s.cpDrop <= preset.maxCpDrop);
    topPool.sort((a, b) => b.effectiveScore - a.effectiveScore);
    return topPool[0].move;
  }

  // Helper: pick a candidate whose centipawn loss sits closest to targetLoss (within [minCp, maxCp])
  const pickNearTargetLoss = (minCp: number, maxCp: number, allowMateBlunder: boolean): LegalMove | null => {
    const eligible = scored.filter(
      (s) => s.cpDrop >= minCp && s.cpDrop <= maxCp && (allowMateBlunder || !s.allowsImmediateMate)
    );
    if (eligible.length === 0) {
      // If no move falls strictly inside [minCp, maxCp], pick the closest imperfect move
      // with cpDrop >= 45% of minCp (instead of snapping all the way back to the #1 engine move).
      const relaxed = scored.filter(
        (s) =>
          s.cpDrop >= Math.round(minCp * 0.45) &&
          s.cpDrop <= Math.round(maxCp * 1.35) &&
          (allowMateBlunder || !s.allowsImmediateMate)
      );
      if (relaxed.length === 0) return null;
      const target = minCp + rand() * Math.max(1, maxCp - minCp);
      relaxed.sort(
        (a, b) =>
          Math.abs(a.cpDrop - target) - a.styleBonus * 0.15 -
          (Math.abs(b.cpDrop - target) - b.styleBonus * 0.15)
      );
      const pickIdx = Math.min(relaxed.length - 1, Math.floor(rand() * Math.min(3, relaxed.length)));
      return relaxed[pickIdx].move;
    }

    const target = minCp + rand() * Math.max(1, maxCp - minCp);
    // Weight candidates sharply around the drawn target centipawn loss
    const sigma = Math.max(25, (maxCp - minCp) * 0.35);
    const weights = eligible.map((s) => {
      const dist = Math.abs(s.cpDrop - target);
      return Math.exp(-dist / sigma) * (1 + Math.max(-0.25, Math.min(0.35, s.styleBonus / 140)));
    });
    const sumW = weights.reduce((acc, w) => acc + w, 0);
    let r = rand() * sumW;
    for (let i = 0; i < eligible.length; i++) {
      r -= weights[i];
      if (r <= 0) return eligible[i].move;
    }
    return eligible[0].move;
  };

  // 3-tier ELO error roll:
  //   [0, blunderChance) -> Blunder band
  //   [blunderChance, blunderChance + mistakeChance) -> Mistake / Inaccuracy band
  //   otherwise -> Normal calibrated softmax band
  const roll = rand();
  if (preset.blunderChance > 0 && roll < preset.blunderChance) {
    const blunderMove = pickNearTargetLoss(
      preset.blunderMinCp,
      preset.blunderMaxCp,
      effElo <= 700
    );
    if (blunderMove) return blunderMove;
  } else if (preset.mistakeChance > 0 && roll < preset.blunderChance + preset.mistakeChance) {
    const mistakeMove = pickNearTargetLoss(
      preset.mistakeMinCp,
      preset.mistakeMaxCp,
      false
    );
    if (mistakeMove) return mistakeMove;
  }

  // Normal calibrated play within preset.maxCpDrop
  let pool = scored.filter(
    (s) => s.cpDrop <= preset.maxCpDrop && (effElo <= 600 || !s.allowsImmediateMate)
  );
  if (pool.length === 0) pool = [scored[0]];

  if (preset.temperature <= 0.5) {
    pool.sort((a, b) => b.effectiveScore - a.effectiveScore);
    return pool[0].move;
  }

  const maxEff = Math.max(...pool.map((p) => p.effectiveScore));
  const weights = pool.map((p) => Math.exp((p.effectiveScore - maxEff) / preset.temperature));
  const sumW = weights.reduce((acc, w) => acc + w, 0);
  let pick = rand() * sumW;
  for (let i = 0; i < pool.length; i++) {
    pick -= weights[i];
    if (pick <= 0) {
      return pool[i].move;
    }
  }
  return pool[0].move;
}

export const stockfishAgent = new StockfishAgent();
