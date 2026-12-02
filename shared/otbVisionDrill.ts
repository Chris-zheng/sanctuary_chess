// OTB 3D Blind-Spot Vision Drill Engine (Phase 2C)
// Targets the two classic 3D over-the-board perspective blind spots:
// 1. Knight L-jump fork/landing squares amidst tall 3D pieces
// 2. Long-diagonal Bishop/Queen line-of-sight attacks behind occluding pieces

export type VisionDrillCategory = 'mixed' | 'knight' | 'diagonal';
export type VisionChallengeKind = 'knight_fork' | 'diagonal_sniper';

export interface VisionChallenge {
  id: string;
  kind: VisionChallengeKind;
  fen: string;
  focalSquare: string; // e.g. 'd4' (the White Knight or White Bishop/Queen)
  targetSquares: string[]; // sorted algebraic squares, e.g. ['c6', 'f5']
  promptZh: string;
  promptEn: string;
  hintZh: string;
  hintEn: string;
}

export interface VisionClickEvaluation {
  square: string;
  status: 'hit' | 'duplicate' | 'miss';
  foundSquares: string[];
  completed: boolean;
  remaining: number;
}

const FILES = 'abcdefgh';

export function rcToAlgebraic(r: number, c: number): string {
  if (r < 0 || r > 7 || c < 0 || c > 7) return '';
  return `${FILES[c]}${8 - r}`;
}

export function algebraicToRc(sq: string): { r: number; c: number } | null {
  if (!sq || sq.length !== 2) return null;
  const c = FILES.indexOf(sq[0].toLowerCase());
  const rank = Number(sq[1]);
  if (c < 0 || !Number.isInteger(rank) || rank < 1 || rank > 8) return null;
  return { r: 8 - rank, c };
}

interface ParsedPiece {
  color: 'w' | 'b';
  type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
}

function parseFenBoard(fen: string): (ParsedPiece | null)[][] {
  const grid: (ParsedPiece | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  const placement = (fen.split(/\s+/)[0] || '').split('/');
  for (let r = 0; r < 8 && r < placement.length; r++) {
    let c = 0;
    for (const ch of placement[r]) {
      if (ch >= '1' && ch <= '8') {
        c += Number(ch);
      } else {
        const lower = ch.toLowerCase();
        if ('pnbrqk'.includes(lower) && c < 8) {
          grid[r][c] = {
            color: ch === ch.toUpperCase() ? 'w' : 'b',
            type: lower as ParsedPiece['type'],
          };
          c++;
        }
      }
    }
  }
  return grid;
}

const KNIGHT_DELTAS: readonly [number, number][] = [
  [-2, -1],
  [-2, 1],
  [-1, -2],
  [-1, 2],
  [1, -2],
  [1, 2],
  [2, -1],
  [2, 1],
];

const DIAGONAL_DIRS: readonly [number, number][] = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

function computeKnightForkSquares(grid: (ParsedPiece | null)[][], nr: number, nc: number): string[] {
  const targets: string[] = [];
  for (const [dr, dc] of KNIGHT_DELTAS) {
    const tr = nr + dr;
    const tc = nc + dc;
    if (tr < 0 || tr > 7 || tc < 0 || tc > 7) continue;
    const dest = grid[tr][tc];
    // Knight cannot land on its own color piece
    if (dest && dest.color === 'w') continue;

    // Count high-value Black pieces attacked from (tr, tc)
    let attackedBlack = 0;
    for (const [adr, adc] of KNIGHT_DELTAS) {
      const ar = tr + adr;
      const ac = tc + adc;
      if (ar < 0 || ar > 7 || ac < 0 || ac > 7) continue;
      const victim = grid[ar][ac];
      if (victim && victim.color === 'b' && victim.type !== 'p') {
        attackedBlack++;
      }
    }
    if (attackedBlack >= 2) {
      targets.push(rcToAlgebraic(tr, tc));
    }
  }
  return targets.sort();
}

function computeDiagonalSniperTargets(
  grid: (ParsedPiece | null)[][],
  br: number,
  bc: number
): string[] {
  const targets: string[] = [];
  for (const [dr, dc] of DIAGONAL_DIRS) {
    let r = br + dr;
    let c = bc + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const p = grid[r][c];
      if (p) {
        if (p.color === 'b') {
          targets.push(rcToAlgebraic(r, c));
        }
        // Line of sight stops at first piece (friend or foe)
        break;
      }
      r += dr;
      c += dc;
    }
  }
  return targets.sort();
}

interface RawVisionSeed {
  id: string;
  kind: VisionChallengeKind;
  fen: string;
  focalSquare: string;
  hintZh: string;
  hintEn: string;
}

// Curated 3D-occlusion positions; exact targetSquares are always computed from the FEN geometry.
const VISION_SEEDS: readonly RawVisionSeed[] = [
  // --- Knight Blind-Spot Fork Drills ---
  {
    id: 'kn_royal_c7',
    kind: 'knight_fork',
    fen: 'r3k2r/pp2pppp/2p5/3N4/2P5/4P3/PP3PPP/R3K2R w KQkq - 0 1',
    focalSquare: 'd5',
    hintZh: '留意王与后翼车构成的“日”字交叉格。',
    hintEn: 'Look for the knight square linking the Black King and Rook.',
  },
  {
    id: 'kn_double_fork',
    kind: 'knight_fork',
    fen: '1r2k3/pp2qppp/3p4/8/3N4/2P2P2/PP4PP/4K3 w - - 0 1',
    focalSquare: 'd4',
    hintZh: '白马从中心出发，检查能同时威胁黑车与黑后的落点。',
    hintEn: 'Check central knight leaps that hit both the Black Rook and Queen at once.',
  },
  {
    id: 'kn_kingside_f7',
    kind: 'knight_fork',
    fen: '3q1k1r/pp3ppp/2p5/4N3/3P4/2P5/PP3PPP/4R1K1 w - - 0 1',
    focalSquare: 'e5',
    hintZh: '王翼兵阵前方往往隐藏着能同时攻击后与车的马步格。',
    hintEn: 'Check knight jumps near the kingside pawns targeting Queen and Rook.',
  },
  {
    id: 'kn_flank_ambush',
    kind: 'knight_fork',
    fen: '5qk1/2r2ppp/4p3/3p4/3N4/2P1P3/PP3PPP/R3K2R w KQ - 0 1',
    focalSquare: 'd4',
    hintZh: '从 3D 低视角容易忽略向斜前方穿透的马步叉击（同时盯住车与后）。',
    hintEn: 'Don’t overlook forward-right knight jumps from d4 forking Rook and Queen.',
  },
  {
    id: 'kn_endgame_sweep',
    kind: 'knight_fork',
    fen: '6k1/3r1p2/1p2p1p1/2q5/4N3/1P3P2/P5PP/5RK1 w - - 0 1',
    focalSquare: 'e4',
    hintZh: '白马一跃即可同时将军并盯住黑车。',
    hintEn: 'One knight leap from e4 forks the Black King and Rook.',
  },
  {
    id: 'kn_queen_bishop',
    kind: 'knight_fork',
    fen: '4k3/1q3rpp/3p4/4p3/4N3/3P1N2/PPP2PPP/R2Q1RK1 w - - 0 1',
    focalSquare: 'e4',
    hintZh: '白马在 e4，找一找能同时打到黑后与黑车的落点。',
    hintEn: 'From e4, find the fork square hitting both the Black Queen and Rook.',
  },

  // --- Long-Diagonal 3D Sniper Drills ---
  {
    id: 'dg_fianchetto_ray',
    kind: 'diagonal_sniper',
    fen: 'r1bq1rk1/pp2ppbp/2np1np1/8/3P4/2N2NP1/PP2PPBP/R1BQ1RK1 w - - 0 1',
    focalSquare: 'g2',
    hintZh: '沿 h1-a8 长斜线向左上透视，注意中间是否有己方或敌方棋子遮挡。',
    hintEn: 'Trace the h1-a8 long diagonal carefully and stop at the first blocker.',
  },
  {
    id: 'dg_center_cross',
    kind: 'diagonal_sniper',
    fen: 'r3k2r/1pp2pp1/p1n2n1p/4p3/3B4/2P2P2/PP4PP/R3K2R w KQkq - 0 1',
    focalSquare: 'd4',
    hintZh: '中心白象辐射四条斜线，逐条排查第一个碰到的黑方棋子。',
    hintEn: 'Scan all four diagonals radiating from d4 and mark every first Black target.',
  },
  {
    id: 'dg_queen_xrays',
    kind: 'diagonal_sniper',
    fen: '2r2rk1/pb3ppp/1p2p3/3n4/2Q5/1P2P3/PB3PPP/2R2RK1 w - - 0 1',
    focalSquare: 'c4',
    hintZh: '仅看白后沿四条斜线的真实打击目标（被前排子力挡住的不算）。',
    hintEn: 'Mark only the Black pieces directly hit along c4’s four diagonals.',
  },
  {
    id: 'dg_b2_sniper',
    kind: 'diagonal_sniper',
    fen: 'r2q1rk1/p1p1bppp/1p1p1n2/4p3/4P3/1P1P1N2/PBP2PPP/R2Q1RK1 w - - 0 1',
    focalSquare: 'b2',
    hintZh: '侧翼象的斜线常被中路兵链阻断，确认 b2 白象真正打到的黑子。',
    hintEn: 'Check whether center pawns block the b2 Bishop along a1-h8.',
  },
  {
    id: 'dg_deep_bishop',
    kind: 'diagonal_sniper',
    fen: '4r1k1/1p3pp1/p1n4p/8/5B2/1P4P1/P4P1P/3R2K1 w - - 0 1',
    focalSquare: 'f4',
    hintZh: '白象在 f4，向左上和右上两条长斜线延伸到底排查黑方目标。',
    hintEn: 'Follow both long diagonals from f4 to find every directly attacked Black piece.',
  },
  {
    id: 'dg_blocked_decoy',
    kind: 'diagonal_sniper',
    fen: 'r1b2rk1/pp2qppp/2n5/3p4/3B4/2N5/PPP2PPP/R2Q1RK1 w - - 0 1',
    focalSquare: 'd4',
    hintZh: '小心前排黑兵或白马造成的遮挡假象！只点真正直接被攻击的黑子。',
    hintEn: 'Watch out for blockers! Only click Black pieces directly struck on d4’s diagonals.',
  },
];

function buildChallengeFromSeed(seed: RawVisionSeed): VisionChallenge | null {
  const grid = parseFenBoard(seed.fen);
  const focalRc = algebraicToRc(seed.focalSquare);
  if (!focalRc) return null;

  const targetSquares =
    seed.kind === 'knight_fork'
      ? computeKnightForkSquares(grid, focalRc.r, focalRc.c)
      : computeDiagonalSniperTargets(grid, focalRc.r, focalRc.c);

  if (targetSquares.length === 0) return null;

  const pieceLabelZh =
    grid[focalRc.r][focalRc.c]?.type === 'q'
      ? '白后'
      : grid[focalRc.r][focalRc.c]?.type === 'b'
      ? '白象'
      : '白马';
  const pieceLabelEn =
    grid[focalRc.r][focalRc.c]?.type === 'q'
      ? 'White Queen'
      : grid[focalRc.r][focalRc.c]?.type === 'b'
      ? 'White Bishop'
      : 'White Knight';

  const count = targetSquares.length;
  const promptZh =
    seed.kind === 'knight_fork'
      ? `3D 马步盲区：点击 ${pieceLabelZh}(${seed.focalSquare}) 一步能同时叉击 ≥2 个黑方非兵子力的落点（共 ${count} 格）`
      : `3D 长斜线视觉：点击 ${pieceLabelZh}(${seed.focalSquare}) 沿斜线实际直接攻击到的所有黑方棋子（共 ${count} 个）`;

  const promptEn =
    seed.kind === 'knight_fork'
      ? `3D Knight Vision: Click all squares where ${pieceLabelEn} (${seed.focalSquare}) forks ≥2 Black pieces (${count} target${count > 1 ? 's' : ''})`
      : `3D Long Diagonal: Click all Black pieces directly attacked along ${pieceLabelEn} (${seed.focalSquare})'s diagonals (${count} target${count > 1 ? 's' : ''})`;

  return {
    id: seed.id,
    kind: seed.kind,
    fen: seed.fen,
    focalSquare: seed.focalSquare,
    targetSquares,
    promptZh,
    promptEn,
    hintZh: seed.hintZh,
    hintEn: seed.hintEn,
  };
}

const BUILT_CHALLENGES: VisionChallenge[] = VISION_SEEDS.map(buildChallengeFromSeed).filter(
  (c): c is VisionChallenge => c !== null
);

export function listVisionChallenges(category: VisionDrillCategory = 'mixed'): VisionChallenge[] {
  if (category === 'knight') {
    return BUILT_CHALLENGES.filter((c) => c.kind === 'knight_fork');
  }
  if (category === 'diagonal') {
    return BUILT_CHALLENGES.filter((c) => c.kind === 'diagonal_sniper');
  }
  return BUILT_CHALLENGES;
}

export function generateVisionChallenge(
  category: VisionDrillCategory = 'mixed',
  index?: number
): VisionChallenge {
  const pool = listVisionChallenges(category);
  const safePool = pool.length > 0 ? pool : BUILT_CHALLENGES;
  const pickIdx =
    typeof index === 'number' && Number.isFinite(index)
      ? Math.abs(Math.trunc(index)) % safePool.length
      : Math.floor(Math.random() * safePool.length);
  return safePool[pickIdx];
}

export function evaluateVisionClick(
  challenge: VisionChallenge,
  foundSquares: string[],
  r: number,
  c: number
): VisionClickEvaluation {
  const square = rcToAlgebraic(r, c);
  const currentSet = new Set(foundSquares);

  if (currentSet.has(square)) {
    return {
      square,
      status: 'duplicate',
      foundSquares: [...currentSet],
      completed: currentSet.size >= challenge.targetSquares.length,
      remaining: Math.max(0, challenge.targetSquares.length - currentSet.size),
    };
  }

  if (challenge.targetSquares.includes(square)) {
    currentSet.add(square);
    const nextFound = [...currentSet].sort();
    const remaining = Math.max(0, challenge.targetSquares.length - nextFound.length);
    return {
      square,
      status: 'hit',
      foundSquares: nextFound,
      completed: remaining === 0,
      remaining,
    };
  }

  return {
    square,
    status: 'miss',
    foundSquares: [...currentSet],
    completed: false,
    remaining: Math.max(0, challenge.targetSquares.length - currentSet.size),
  };
}
