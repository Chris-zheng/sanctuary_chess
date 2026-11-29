// Browser Web Worker Stockfish UCI Agent with ELO Calibration (400–2500+), Training Modes & Opening Training Goals
import {
  TrainingGoalId,
  TrainingModeId,
  getEloPreset,
  getTrainingGoal,
  getTrainingMode,
  pickBookMove,
} from './trainingData';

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

interface PvCandidate {
  multipv: number;
  uci: string;
  cp: number; // centipawns from side-to-move perspective
  isMate: boolean;
  mateIn?: number;
  pvLen: number;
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
   * Lightweight (~90-110ms) asynchronous board evaluation running on a dedicated secondary worker.
   * Returns score from the side-to-move perspective (caller flips for White perspective).
   */
  public async evaluatePositionLive(
    fen: string,
    depth = 8,
    movetimeMs = 100
  ): Promise<{ cp: number; isMate: boolean; mateIn?: number } | null> {
    const ok = await this.initEvalWorker();
    if (!ok || !this.evalWorker) return null;

    this.cancelLiveEval();
    const mySeq = ++this.evalSeq;
    const w = this.evalWorker;

    return new Promise((resolve) => {
      let latest: { cp: number; isMate: boolean; mateIn?: number } | null = null;
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(safetyTimer);
        if (this.evalCancel === finish) {
          this.evalCancel = null;
        }
        w.onmessage = null;
        resolve(mySeq === this.evalSeq ? latest : null);
      };

      this.evalCancel = finish;
      const safetyTimer = setTimeout(() => {
        try {
          w.postMessage('stop');
        } catch {
          // ignore
        }
        finish();
      }, Math.max(900, movetimeMs + 700));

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
          if (mateMatch) {
            const mateIn = parseInt(mateMatch[1], 10);
            latest = {
              cp: mateIn > 0 ? 10000 - mateIn * 10 : -10000 - mateIn * 10,
              isMate: true,
              mateIn,
            };
          } else if (cpMatch) {
            latest = {
              cp: parseInt(cpMatch[1], 10),
              isMate: false,
            };
          }
        } else if (line.startsWith('bestmove ')) {
          finish();
        }
      };

      w.postMessage('setoption name Skill Level value 20');
      w.postMessage('setoption name MultiPV value 1');
      w.postMessage(`position fen ${fen}`);
      w.postMessage(`go depth ${depth} movetime ${movetimeMs}`);
    });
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
    const candidates = await this.queryStockfishMultiPv({
      fen,
      skillLevel: 20,
      contempt: 0,
      depth,
      movetimeMs: this.usingWasm ? movetimeMs : Math.round(movetimeMs * 1.25),
      multiPv: 1,
      seq: mySeq,
    });
    if (mySeq !== this.requestSeq || candidates.length === 0) {
      return { cp: 0, isMate: false };
    }
    const top = candidates[0];
    return {
      cp: top.cp,
      isMate: top.isMate,
      mateIn: top.mateIn,
      bestMove: top.uci,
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

    const goalId: TrainingGoalId = trainingGoal || 'adaptive_mix';
    const goalCfg = getTrainingGoal(goalId);

    // 1. Opening / Training Goal Book Lookup
    // When the player explicitly selects a specialized Training Goal (e.g., Aggressive Gambit or Solid Positional),
    // boost book adherence so they reliably practice against that opening repertoire.
    const bookChance =
      goalId !== 'adaptive_mix'
        ? elo <= 600
          ? 0.78
          : elo <= 1000
          ? 0.90
          : 0.96
        : elo <= 600
        ? 0.45
        : elo <= 1000
        ? 0.72
        : 0.94;
    if (Math.random() < bookChance) {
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

    const preset = getEloPreset(elo);
    const modeCfg = getTrainingMode(mode);
    const effectiveContempt = Math.max(-100, Math.min(100, modeCfg.contempt + goalCfg.contemptBias));
    const fullMoveNum = Math.floor(uciHistory.length / 2) + 1;
    const fen = boardToFen(boardState, turn, fullMoveNum);

    // Ensure at least 3 PV lines when we need style re-ranking on mid/low ELO
    const effectiveMultiPv =
      mode === 'balanced' && elo >= 2200
        ? 1
        : Math.min(legalMoves.length, Math.max(preset.multiPv, mode !== 'balanced' && elo < 2500 ? 4 : 1));

    const candidates = await this.queryStockfishMultiPv({
      fen,
      skillLevel: preset.skillLevel,
      contempt: effectiveContempt,
      depth: preset.depth,
      movetimeMs: this.usingWasm ? preset.movetimeMs : Math.round(preset.movetimeMs * 1.15),
      multiPv: effectiveMultiPv,
      seq: mySeq,
    });

    if (mySeq !== this.requestSeq) return null;
    if (candidates.length === 0) return null;

    return this.selectStyledCandidate({
      candidates,
      boardState,
      turn,
      legalMoves,
      elo,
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
    seq: number;
  }): Promise<PvCandidate[]> {
    return new Promise((resolve) => {
      if (!this.worker) {
        resolve([]);
        return;
      }

      const w = this.worker;
      const pvMap = new Map<number, PvCandidate>();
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

        const list = Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);
        if (list.length === 0 && bestMoveFallback) {
          list.push({ multipv: 1, uci: bestMoveFallback, cp: 0, isMate: false, pvLen: 1 });
        }
        resolve(list);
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
      }, Math.max(2200, opts.movetimeMs + 1800));

      w.onmessage = (ev) => {
        if (opts.seq !== this.requestSeq) {
          finish();
          return;
        }
        const line = typeof ev.data === 'string' ? ev.data : '';
        if (!line) return;

        if (line.startsWith('info ') && line.includes(' pv ')) {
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

          pvMap.set(multipv, { multipv, uci, cp, isMate, mateIn, pvLen });
        } else if (line.startsWith('bestmove ')) {
          const bm = line.split(/\s+/)[1];
          if (bm && bm !== '(none)') {
            bestMoveFallback = bm;
          }
          finish();
        }
      };

      w.postMessage(`setoption name Skill Level value ${opts.skillLevel}`);
      w.postMessage(`setoption name Contempt value ${opts.contempt}`);
      w.postMessage(`setoption name MultiPV value ${opts.multiPv}`);
      w.postMessage(`position fen ${opts.fen}`);
      w.postMessage(`go depth ${opts.depth} movetime ${opts.movetimeMs}`);
    });
  }

  private selectStyledCandidate(params: {
    candidates: PvCandidate[];
    boardState: (BoardCell | null)[][];
    turn: 'w' | 'b';
    legalMoves: LegalMove[];
    elo: number;
    mode: TrainingModeId;
    isInCheckAfterMove?: (move: LegalMove) => boolean;
  }): LegalMove | null {
    const { candidates, boardState, turn, legalMoves, elo, mode, isInCheckAfterMove } = params;
    const preset = getEloPreset(elo);

    // Map PV candidates to legal move objects
    const mapped: Array<{ pv: PvCandidate; move: LegalMove }> = [];
    for (const pv of candidates) {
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
        mapped.push({ pv, move: lm });
      }
    }

    if (mapped.length === 0) return null;
    if (mapped.length === 1) return mapped[0].move;

    // Sort strictly by engine centipawn score descending
    mapped.sort((a, b) => b.pv.cp - a.pv.cp);
    const bestCp = mapped[0].pv.cp;

    // Never miss a forced mate-in-1 at >= 1000 ELO
    if (elo >= 1000 && mapped[0].pv.isMate && (mapped[0].pv.mateIn ?? 99) === 1) {
      return mapped[0].move;
    }

    // Locate enemy king for attack/defense heuristics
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

    // Compute style bonus (scaled down smoothly at master ELO so GM never blunders)
    const styleScale = elo >= 2500 ? 0.12 : elo >= 2200 ? 0.25 : elo >= 1800 ? 0.5 : 1.0;

    const scored = mapped.map((item, idx) => {
      const { move, pv } = item;
      const mover = boardState[move.fromR]?.[move.fromC];
      const target = boardState[move.toR]?.[move.toC];
      const cpDrop = Math.max(0, bestCp - pv.cp);

      let styleBonus = 0;
      const givesCheck = isInCheckAfterMove ? isInCheckAfterMove(move) : false;

      if (mode === 'attack') {
        if (givesCheck) styleBonus += 42;
        if (mover) {
          const distBefore = Math.abs(move.fromR - oppKingR) + Math.abs(move.fromC - oppKingC);
          const distAfter = Math.abs(move.toR - oppKingR) + Math.abs(move.toC - oppKingC);
          if (distAfter < distBefore) styleBonus += (distBefore - distAfter) * 14;
          // Push forward toward enemy camp
          const forward = turn === 'w' ? move.fromR - move.toR : move.toR - move.fromR;
          if (forward > 0) styleBonus += forward * 8;
          // Avoid trading queens when trying to build an attack
          if (mover.type === 'queen' && target?.type === 'queen') styleBonus -= 55;
        }
        if (target && target.type !== 'queen') styleBonus += 18;
      } else if (mode === 'defense') {
        if (move.castle) styleBonus += 65;
        if (mover) {
          // Keep king safe, develop solidly, avoid reckless lunges
          const homeRank = turn === 'w' ? 7 : 0;
          const ownHalf = turn === 'w' ? move.toR >= 4 : move.toR <= 3;
          if (ownHalf) styleBonus += 16;
          if (mover.type === 'pawn' && Math.abs(move.toC - 4) <= 2 && Math.abs(move.toR - homeRank) <= 3) {
            styleBonus += 15;
          }
          if (target && PIECE_VAL[target.type] >= PIECE_VAL[mover.type]) {
            styleBonus += 24; // clean solid trades
          }
        }
      } else if (mode === 'tricky') {
        if (givesCheck) styleBonus += 34;
        if (mover?.type === 'knight') styleBonus += 26; // knights create forks & tricky tactics
        if (target && mover && PIECE_VAL[target.type] < PIECE_VAL[mover.type]) {
          // Tactical sacrifice / sharp grab within allowed cpDrop
          styleBonus += 28;
        }
        if (pv.pvLen >= 5) styleBonus += 14; // deeper forcing tactical sequence
        // Prefer sharp secondary lines over dry positional top line when close in eval
        if (idx === 1 && cpDrop <= Math.max(45, preset.maxCpDrop * 0.5)) {
          styleBonus += 22;
        }
      } else if (mode === 'endgame') {
        // Actively trade down into pure endgames (especially queens & heavy pieces)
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
          // Active king in center during endgame
          const centerDist = Math.abs(3.5 - move.toR) + Math.abs(3.5 - move.toC);
          styleBonus += (7 - centerDist) * 8;
        }
      }

      return {
        move,
        cp: pv.cp,
        cpDrop,
        effectiveScore: pv.cp + styleBonus * styleScale,
      };
    });

    // At 2500+ GM level, strictly pick the strongest within 5cp
    if (elo >= 2500) {
      const topPool = scored.filter((s) => s.cpDrop <= 5);
      topPool.sort((a, b) => b.effectiveScore - a.effectiveScore);
      return topPool[0].move;
    }

    // Filter to moves within this ELO's acceptable centipawn drop window
    // (At low ELO, occasionally allow a slightly wider inaccuracy if blunderChance triggers)
    const blunderTriggered = Math.random() < preset.blunderChance;
    const allowedDrop = blunderTriggered ? preset.maxCpDrop * 1.45 : preset.maxCpDrop;
    let pool = scored.filter((s) => s.cpDrop <= allowedDrop);
    if (pool.length === 0) pool = [scored[0]];

    // If temperature is near zero (high ELO), pick highest effectiveScore deterministically
    if (preset.temperature <= 2) {
      pool.sort((a, b) => b.effectiveScore - a.effectiveScore);
      return pool[0].move;
    }

    // Softmax probabilistic sampling over effectiveScore for realistic human-like play at lower ELOs
    const maxEff = Math.max(...pool.map((p) => p.effectiveScore));
    const weights = pool.map((p) => Math.exp((p.effectiveScore - maxEff) / preset.temperature));
    const sumW = weights.reduce((acc, w) => acc + w, 0);
    let pick = Math.random() * sumW;
    for (let i = 0; i < pool.length; i++) {
      pick -= weights[i];
      if (pick <= 0) {
        return pool[i].move;
      }
    }
    return pool[0].move;
  }
}

export const stockfishAgent = new StockfishAgent();
