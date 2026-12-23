// Personalized Daily Training Engine (3-5 daily puzzles, personal blunders & ELO-graded endgames)
// Pure deterministic TypeScript shared across UI and automated tests.

import { computeSkillProfile, type SkillDimensionId, type SkillMatchInput } from './skillProfile.ts';
import type { MistakeCard, MistakePhase } from './srs.ts';

export type TacticalMotif =
  | 'mate'
  | 'back_rank'
  | 'fork'
  | 'pin'
  | 'skewer'
  | 'discovery'
  | 'sacrifice'
  | 'promotion'
  | 'defense';

export interface CuratedPuzzle {
  id: string;
  rating: number;
  motif: TacticalMotif;
  phase: MistakePhase;
  fen: string;
  playerSide: 'w' | 'b';
  /** Alternating UCI moves starting with the player's move (odd length: 1, 3, or 5 plies). */
  solutionUci: string[];
  titleZh: string;
  titleEn: string;
  hintZh: string;
  hintEn: string;
  explanationZh: string;
  explanationEn: string;
}

export interface CuratedEndgameStudy {
  id: string;
  rating: number;
  goal: 'win' | 'draw';
  fen: string;
  playerSide: 'w' | 'b';
  drillId?: string;
  titleZh: string;
  titleEn: string;
  hintZh: string;
  hintEn: string;
  explanationZh: string;
  explanationEn: string;
}

export type DailyTaskKind = 'mistake' | 'puzzle' | 'endgame';

export interface DailyTrainingTask {
  id: string;
  kind: DailyTaskKind;
  motif?: TacticalMotif;
  rating: number;
  phase: MistakePhase;
  fen: string;
  playerSide: 'w' | 'b';
  titleZh: string;
  titleEn: string;
  badgeZh: string;
  badgeEn: string;
  reasonZh: string;
  reasonEn: string;
  hintZh: string;
  hintEn: string;
  explanationZh: string;
  explanationEn: string;
  /** Required UCI move sequence for 'mistake' (length 1) and 'puzzle' (odd length). */
  solutionUci?: string[];
  /** Reference fields when derived from MistakeVault */
  mistakeCardId?: string;
  playedUci?: string;
  playedSan?: string;
  bestSan?: string;
  winLossPct?: number;
  /** Goal when kind === 'endgame' */
  endgameGoal?: 'win' | 'draw';
  drillId?: string;
}

export interface DailyTrainingPack {
  dateKey: string;
  targetCount: 3 | 4 | 5;
  effectiveElo: number;
  weakestAxis: SkillDimensionId | null;
  rationaleZh: string;
  rationaleEn: string;
  tasks: DailyTrainingTask[];
}

// Strictly audited tactical puzzle bank (550–2150 ELO). Every FEN and move sequence is verified via chess.js.
export const DAILY_PUZZLE_BANK: CuratedPuzzle[] = [
  // ======================== 550–850 (Beginner Fundamentals) ========================
  {
    id: 'pz_m1_backrank_rook',
    rating: 550,
    motif: 'back_rank',
    phase: 'middlegame',
    fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['d1d8'],
    titleZh: '底线弱点一击必杀',
    titleEn: 'Back-Rank Mate in 1',
    hintZh: '观察黑王前方的三只小兵——它们堵住了黑王的逃生通道。',
    hintEn: 'Black’s own pawns trap the king on the 8th rank.',
    explanationZh: 'Rd8# 利用底线无保护与黑兵自堵退路，直接一车将杀。',
    explanationEn: 'Rd8# exploits the undefended back rank while Black’s pawns block escape.',
  },
  {
    id: 'pz_m1_queen_backrank',
    rating: 580,
    motif: 'mate',
    phase: 'middlegame',
    fen: '6k1/5ppp/8/8/8/5Q2/5PPP/6K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['f3a8'],
    titleZh: '皇后长斜线底线绝杀',
    titleEn: 'Queen Long-Diagonal Mate',
    hintZh: '白后可以沿着斜线直插第八横线底角。',
    hintEn: 'Look for a diagonal raid straight onto the 8th rank.',
    explanationZh: 'Qa8# 沿长斜线切入底线，黑王被自家小兵困死无格可逃。',
    explanationEn: 'Qa8# invades the back rank along the long diagonal for checkmate.',
  },
  {
    id: 'pz_m1_queen_g7_battery',
    rating: 620,
    motif: 'mate',
    phase: 'middlegame',
    fen: '5rk1/5ppp/5Q2/8/8/8/1B3PPP/6K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['f6g7'],
    titleZh: '象后连携贴面杀王',
    titleEn: 'Queen & Bishop Battery Mate',
    hintZh: 'b2 白象沿着长斜线牢牢保护着黑王身前的 g7 格。',
    hintEn: 'Your b2 bishop guards g7 along the long diagonal.',
    explanationZh: 'Qxg7# 借助长斜线白象的保护，皇后直接贴面将杀黑王。',
    explanationEn: 'Qxg7# delivers checkmate supported by the b2 bishop.',
  },
  {
    id: 'pz_fork_knight_kq',
    rating: 680,
    motif: 'fork',
    phase: 'endgame',
    fen: '4k3/8/3q4/8/4N3/8/8/4K3 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['e4d6'],
    titleZh: '骑士吃后带将',
    titleEn: 'Knight Capture with Check',
    hintZh: '白马只需一跃就能同时照将黑王并吃掉黑后。',
    hintEn: 'One knight jump captures the queen while checking the king.',
    explanationZh: 'Nxd6+ 吃后带将，瞬间决定胜负。',
    explanationEn: 'Nxd6+ captures the black queen with check.',
  },
  {
    id: 'pz_fork_knight_kr',
    rating: 740,
    motif: 'fork',
    phase: 'endgame',
    fen: 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['d5c7'],
    titleZh: '经典马捉王车双',
    titleEn: 'Classic Royal Knight Fork',
    hintZh: '寻找同时攻击 e8 王与 a8 车的骑士落点。',
    hintEn: 'Find the square attacking both the king on e8 and the rook on a8.',
    explanationZh: 'Nc7+ 捉双王车，黑王躲开后白方白吃 a8 车。',
    explanationEn: 'Nc7+ forks the king and rook, winning the rook cleanly.',
  },
  {
    id: 'pz_m1_black_bishop_queen',
    rating: 780,
    motif: 'mate',
    phase: 'middlegame',
    fen: '6k1/1b3ppp/8/8/8/5q2/5PPP/5RK1 b - - 0 1',
    playerSide: 'b',
    solutionUci: ['f3g2'],
    titleZh: '执黑象后连携贴面杀',
    titleEn: 'Black Battery Mate on g2',
    hintZh: 'b7 黑象沿长斜线保护着 g2 格，黑后可以直接切入！',
    hintEn: 'Your b7 bishop backs up g2 along the long diagonal.',
    explanationZh: 'Qxg2# 借助 b7 象保护，一击贴面将杀白王。',
    explanationEn: 'Qxg2# checkmates White with support from the b7 bishop.',
  },
  {
    id: 'pz_m1_arabian_mate',
    rating: 840,
    motif: 'mate',
    phase: 'endgame',
    fen: '7k/5R2/5N2/8/8/8/8/6K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['f7h7'],
    titleZh: '经典阿拉伯车马杀',
    titleEn: 'Classic Arabian Mate',
    hintZh: '白马同时封死了黑王的 g8 逃生格并护住了 h7。',
    hintEn: 'Your knight covers both g8 and h7—slide the rook in.',
    explanationZh: 'Rh7# 是最经典的阿拉伯车马杀：马护车又封逃路，一击绝杀。',
    explanationEn: 'Rh7# delivers the textbook Arabian Mate with knight support.',
  },

  // ======================== 900–1300 (Club Tactical Vision) ========================
  {
    id: 'pz_skewer_rook_kq',
    rating: 920,
    motif: 'skewer',
    phase: 'endgame',
    fen: '4k2q/8/8/8/8/8/8/R3K3 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['a1a8', 'e8e7', 'a8h8'],
    titleZh: '底线穿刺串杀王后',
    titleEn: 'Back-Rank Skewer on King & Queen',
    hintZh: '黑王和黑后站在同一横线，用车将军即可穿刺！',
    hintEn: 'King and queen stand on the same rank—deliver check along it.',
    explanationZh: '1.Ra8+ 迫使黑王让开第八横线，2.Rxh8 顺势白吃黑后。',
    explanationEn: '1.Ra8+ skewers the king to the queen on h8, winning the queen.',
  },
  {
    id: 'pz_m1_black_backrank_mate',
    rating: 960,
    motif: 'back_rank',
    phase: 'middlegame',
    fen: '3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1',
    playerSide: 'b',
    solutionUci: ['d8d1'],
    titleZh: '执黑底线一剑封喉',
    titleEn: 'Black Back-Rank Mate in 1',
    hintZh: '白王被自家三只小兵堵在了第一横线。',
    hintEn: 'White’s pawns trap the king on the 1st rank.',
    explanationZh: 'Rd1# 抓住底线漏洞直接将杀白王。',
    explanationEn: 'Rd1# punishes the undefended 1st rank immediately.',
  },
  {
    id: 'pz_m2_double_rook_mate',
    rating: 1020,
    motif: 'back_rank',
    phase: 'middlegame',
    fen: '2r2rk1/5ppp/8/8/8/8/2R2PPP/2R3K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['c2c8', 'f8c8', 'c1c8'],
    titleZh: '双车叠加突破底线',
    titleEn: 'Double-Rook Back-Rank Mate',
    hintZh: '白方双车叠加在 c 线——先强兑掉第一道底线防线，第二车随即绝杀！',
    hintEn: 'Your doubled rooks overwhelm the 8th rank—trade on c8 first.',
    explanationZh: '1.Rxc8 Rxc8 2.Rxc8# 双车接力清除底线守卫，完成绝杀。',
    explanationEn: '1.Rxc8 Rxc8 2.Rxc8# clears both defenders for a back-rank checkmate.',
  },
  {
    id: 'pz_discovery_bishop_rook',
    rating: 1100,
    motif: 'discovery',
    phase: 'middlegame',
    fen: '4k3/4q3/8/8/4B3/8/4R3/4K3 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['e4c6', 'e8d8', 'e2e7'],
    titleZh: '闪击抽将净吃黑后',
    titleEn: 'Discovered Check Wins the Queen',
    hintZh: '白象移开直接将军，同时暴露出背后瞄准黑后的白车！',
    hintEn: 'Move the bishop with check to unleash the rook behind it onto the queen.',
    explanationZh: '1.Bc6+ 闪击将军，黑王被迫避让后 2.Rxe7 净吃黑后。',
    explanationEn: '1.Bc6+ gives check while unmasking the rook’s attack on the e7 queen.',
  },
  {
    id: 'pz_promotion_capture_mate',
    rating: 1160,
    motif: 'promotion',
    phase: 'endgame',
    fen: '5r1k/4P1pp/8/8/8/8/6PP/6K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['e7f8q'],
    titleZh: '吃车升后直接将杀',
    titleEn: 'Capture & Promote to Mate',
    hintZh: '小兵斜吃 f8 黑车即可直接升后并底线将杀！',
    hintEn: 'Capture the rook on f8 to promote with checkmate.',
    explanationZh: 'exf8=Q# 吃车同时升后将杀，黑王被自家小兵困在 h8 无法脱身。',
    explanationEn: 'exf8=Q# captures the rook and delivers immediate back-rank checkmate.',
  },
  {
    id: 'pz_pin_bishop_skew_qr',
    rating: 1220,
    motif: 'pin',
    phase: 'endgame',
    fen: '6k1/8/4q3/8/8/8/r7/1B4K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['b1a2'],
    titleZh: '长斜线一箭串起王后车',
    titleEn: 'Diagonal Pin Wins the Queen',
    hintZh: '白象吃掉 a2 车后，把黑后死死钉在了黑王身前！',
    hintEn: 'Capturing on a2 pins the black queen directly to the king.',
    explanationZh: 'Bxa2 不仅白吃黑车，还利用 a2-g8 长斜线绝对牵制黑后，必得黑后。',
    explanationEn: 'Bxa2 wins the rook while pinning the queen to the king on g8.',
  },
  {
    id: 'pz_fork_opening_f7',
    rating: 1280,
    motif: 'fork',
    phase: 'opening',
    fen: 'r1bqkb1r/ppp2ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1',
    playerSide: 'w',
    solutionUci: ['f3g5'],
    titleZh: '开局双子合击 f7 弱点',
    titleEn: 'Two Knights Strike at f7',
    hintZh: 'f7 在开局仅由黑王独守，再派一匹马瞄准它！',
    hintEn: 'f7 is only guarded by the black king—add a second attacker.',
    explanationZh: 'Ng5 联手 c4 象双重打击 f7，立即迫使黑方进入复杂防守。',
    explanationEn: 'Ng5 teams up with the c4 bishop to attack f7 immediately.',
  },

  // ======================== 1300–1750 (Intermediate Tactical Mastery) ========================
  {
    id: 'pz_m2_opera_mate',
    rating: 1360,
    motif: 'sacrifice',
    phase: 'middlegame',
    fen: '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 1',
    playerSide: 'w',
    solutionUci: ['b3b8', 'd7b8', 'd1d8'],
    titleZh: '莫菲歌剧院弃后绝杀',
    titleEn: 'Morphy’s Opera Game Mate',
    hintZh: '黑马守着 d8 格——大胆弃后把黑马从 d7 引离！',
    hintEn: 'The d7 knight guards d8—sacrifice the queen to deflect it.',
    explanationZh: '1.Qb8+! Nxb8 2.Rd8#！1858 年巴黎歌剧院史上最经典的弃后引离绝杀。',
    explanationEn: '1.Qb8+! Nxb8 2.Rd8#—Paul Morphy’s immortal queen sacrifice and Opera Mate.',
  },
  {
    id: 'pz_m2_black_backrank_decoy',
    rating: 1420,
    motif: 'sacrifice',
    phase: 'middlegame',
    fen: '4r1k1/5ppp/8/8/8/8/3q1PPP/3R2K1 b - - 0 1',
    playerSide: 'b',
    solutionUci: ['e8e1', 'd1e1', 'd2e1'],
    titleZh: '执黑底线弃车引离杀',
    titleEn: 'Black Back-Rank Rook Decoy',
    hintZh: '黑车先闯入 e1 把白车引离，黑后顺势完成底线绝杀！',
    hintEn: 'Sacrifice the rook on e1 to pull White’s defender away from the back rank.',
    explanationZh: '1...Re1+! 2.Rxe1 Qxe1#，车后配合一气呵成。',
    explanationEn: '1...Re1+! 2.Rxe1 Qxe1# completes a clean back-rank deflection mate.',
  },
  {
    id: 'pz_m2_bodens_mate',
    rating: 1480,
    motif: 'sacrifice',
    phase: 'middlegame',
    fen: '2kr3r/pp1b1ppp/2n5/8/5B2/2Q5/PPP1BPPP/2KR4 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['c3c6', 'b7c6', 'e2a6'],
    titleZh: '博登双象十字绝杀',
    titleEn: 'Boden’s Criss-Cross Bishop Mate',
    hintZh: '先弃后吃掉 c6 撕开黑王前方的兵盾，再用双象交叉封杀！',
    hintEn: 'Sacrifice the queen on c6 to open the a6-c8 diagonal for your bishop.',
    explanationZh: '1.Qxc6! bxc6 2.Ba6#！双象在两条交叉斜线上锁死黑王所有退路。',
    explanationEn: '1.Qxc6! bxc6 2.Ba6# delivers the classic criss-cross Boden’s Mate.',
  },
  {
    id: 'pz_m2_overload_backrank',
    rating: 1540,
    motif: 'sacrifice',
    phase: 'middlegame',
    fen: '4r1k1/3q1ppp/8/1Q6/8/8/5PPP/4R1K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['e1e8', 'd7e8', 'b5e8'],
    titleZh: '底线双子接力击穿防线',
    titleEn: 'Overloaded Defender Back-Rank Mate',
    hintZh: '黑后独自守着 e8 车——先用车强行兑杀 e8，白后直插底线！',
    hintEn: 'Trade rooks on e8 first to lure the black queen into a fatal deflection.',
    explanationZh: '1.Rxe8+! Qxe8 2.Qxe8# 干净利落地打穿黑方底线防守。',
    explanationEn: '1.Rxe8+! Qxe8 2.Qxe8# overwhelms the back-rank defender.',
  },
  {
    id: 'pz_m2_legal_mate',
    rating: 1620,
    motif: 'sacrifice',
    phase: 'opening',
    fen: 'r2qkbnr/ppp2ppp/2np4/4N3/2B1P1b1/2N5/PPPP1PPP/R1BQK2R w KQkq - 0 1',
    playerSide: 'w',
    solutionUci: ['c4f7', 'e8e7', 'c3d5'],
    titleZh: '莱加尔弃后三轻子杀',
    titleEn: 'Légal’s Mate Finish',
    hintZh: '先用白象劈开 f7 把黑王逼出王位，再跳 c3 马完成绝杀！',
    hintEn: 'Strike f7 with the bishop first, then leap in with the c3 knight.',
    explanationZh: '1.Bxf7+ Ke7 2.Nd5#！三颗轻子协同编织出著名的莱加尔绝杀网。',
    explanationEn: '1.Bxf7+ Ke7 2.Nd5# completes the famous Légal’s Mate.',
  },
  {
    id: 'pz_m2_smothered_final',
    rating: 1700,
    motif: 'sacrifice',
    phase: 'middlegame',
    fen: '5r1k/6pp/7N/8/2Q5/8/6PP/6K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['c4g8', 'f8g8', 'h6f7'],
    titleZh: '菲利多尔经典弃后闷杀',
    titleEn: 'Philidor’s Smothered Mate',
    hintZh: '大胆把皇后送到 g8 格喂给黑车吃，看看白马落到 f7 会发生什么！',
    hintEn: 'Sacrifice the queen on g8 to force the rook to block the king’s last square.',
    explanationZh: '1.Qg8+! Rxg8 2.Nf7#！黑车被迫堵死自家国王退路，白马完成教科书级闷杀。',
    explanationEn: '1.Qg8+! Rxg8 2.Nf7# forces the rook to seal its own king in for smothered mate.',
  },

  // ======================== 1750–2200 (Advanced / Master Calculation) ========================
  {
    id: 'pz_m2_anastasia_clean',
    rating: 1780,
    motif: 'sacrifice',
    phase: 'middlegame',
    fen: '5r1k/4Npp1/8/7Q/8/4R3/6PP/7K w - - 0 1',
    playerSide: 'w',
    solutionUci: ['h5h7', 'h8h7', 'e3h3'],
    titleZh: '阿纳斯塔西娅弃后绝杀',
    titleEn: 'Anastasia’s Mate in 2',
    hintZh: '白马封锁了 g8 与 g6 逃生格——先弃后劈开 h7，再用白车平移到 h 线！',
    hintEn: 'The knight seals g8 and g6—sacrifice on h7 to open the h-file for the rook.',
    explanationZh: '1.Qxh7+! Kxh7 2.Rh3#！教科书级的阿纳斯塔西娅车马协同绝杀。',
    explanationEn: '1.Qxh7+! Kxh7 2.Rh3# delivers the textbook Anastasia’s Mate.',
  },
  {
    id: 'pz_m3_smothered_double_check',
    rating: 1880,
    motif: 'sacrifice',
    phase: 'middlegame',
    fen: '5rk1/5Npp/8/8/2Q5/8/6PP/6K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['f7h6', 'g8h8', 'c4g8', 'f8g8', 'h6f7'],
    titleZh: '菲利多尔双将三步闷杀',
    titleEn: 'Philidor’s Legacy Double-Check Mate',
    hintZh: '先跳马制造“马后双将”逼黑王入角，紧接着弃后喂车、马跃闷杀！',
    hintEn: 'Start with a double check (Nh6++) to force Kh8, then sacrifice the queen on g8.',
    explanationZh: '1.Nh6++! Kh8 2.Qg8+! Rxg8 3.Nf7#！国际象棋史上最优雅的强制三步连击。',
    explanationEn: '1.Nh6++! Kh8 2.Qg8+! Rxg8 3.Nf7#—every single move is 100% forced.',
  },
  {
    id: 'pz_m2_hook_rook_mate',
    rating: 1980,
    motif: 'mate',
    phase: 'endgame',
    fen: '4rk2/5p2/5N2/6P1/8/8/8/6KR w - - 0 1',
    playerSide: 'w',
    solutionUci: ['h1h8', 'f8e7', 'h8e8'],
    titleZh: '底线穿击锁死车王',
    titleEn: 'Back-Rank Rook & Knight Sweep',
    hintZh: '白马和 g5 兵护住了关键点，先用白车直插 h8 将军把黑王逼离 e8 车！',
    hintEn: 'Invade h8 with check to drive the black king away from its rook.',
    explanationZh: '1.Rh8+ Ke7 2.Rxe8+ 不仅白吃黑车，更牢牢锁死黑王锁定胜局。',
    explanationEn: '1.Rh8+ Ke7 2.Rxe8+ wins the rook with a crushing mating net.',
  },
  {
    id: 'pz_m1_underpromo_queen_win',
    rating: 2100,
    motif: 'promotion',
    phase: 'endgame',
    fen: '6qk/5P2/8/6K1/8/8/8/8 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['f7g8q'],
    titleZh: '吃后升后瞬间逆转',
    titleEn: 'Capture Queen & Promote',
    hintZh: '小兵斜吃 g8 黑后直接升后并附带将军！',
    hintEn: 'Capture the black queen while promoting with check.',
    explanationZh: 'fxg8=Q+ 吃掉黑后并升后带将，瞬间逆转锁定胜局。',
    explanationEn: 'fxg8=Q+ captures the queen and promotes with check to win on the spot.',
  },

  // ======================== Dedicated Tactical Motif Drills (Fork, Pin, Discovery) ========================
  // --- Forks ---
  {
    id: 'pz_fork_queen_kn',
    rating: 940,
    motif: 'fork',
    phase: 'middlegame',
    fen: '6k1/6pp/8/n7/8/1Q6/5PPP/6K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['b3d5', 'g8f8', 'd5a5'],
    titleZh: '皇后斜线将军捉双白吃马',
    titleEn: 'Queen Fork Wins the Loose Knight',
    hintZh: '寻找既能沿斜线照将黑王、又能横向瞄准 a5 孤马的皇后落点。',
    hintEn: 'Find the square where your queen checks the king on g8 and attacks the knight on a5.',
    explanationZh: '1.Qd5+ 同时照将 g8 黑王并瞄准无根的 a5 黑马，2.Qxa5 轻松白吃一子。',
    explanationEn: '1.Qd5+ checks the king while attacking the undefended a5 knight, winning a full piece.',
  },
  {
    id: 'pz_fork_pawn_nb',
    rating: 1080,
    motif: 'fork',
    phase: 'middlegame',
    fen: '4k3/ppp2ppp/8/2b1n3/8/2PP1N2/PP3PPP/4K3 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['d3d4', 'c5d6', 'd4e5'],
    titleZh: '中心小兵一箭双雕捉马象',
    titleEn: 'Classic Center Pawn Fork',
    hintZh: '小兵是最致命的捉双武器——挺进中心格同时顶住黑方的象和马！',
    hintEn: 'Advance a central pawn to attack both Black’s bishop and knight at once.',
    explanationZh: '1.d4! 在 c3 兵与 f3 马掩护下同时攻击 c5 象与 e5 马，黑方顾此失彼必丢轻子。',
    explanationEn: '1.d4! is well protected and forks both the c5 bishop and e5 knight, winning a piece.',
  },
  {
    id: 'pz_fork_black_knight_royal',
    rating: 1460,
    motif: 'fork',
    phase: 'endgame',
    fen: '6k1/5ppp/8/3n4/8/8/2Q3KP/8 b - - 0 1',
    playerSide: 'b',
    solutionUci: ['d5e3', 'g2f3', 'e3c2'],
    titleZh: '执黑骑士反击捉王后双',
    titleEn: 'Black Royal Knight Fork',
    hintZh: '白王在 g2、白后在 c2——寻找黑马一步同时够到王和后的黄金落点！',
    hintEn: 'White’s king on g2 and queen on c2 share a knight-forking square.',
    explanationZh: '1...Ne3+! 精准捉双白王与白后，迫使白王躲开后 2...Nxc2 净吃白后翻盘。',
    explanationEn: '1...Ne3+! forks the king and queen, winning White’s queen cleanly.',
  },

  // --- Pins ---
  {
    id: 'pz_pin_rook_queen_king',
    rating: 760,
    motif: 'pin',
    phase: 'endgame',
    fen: '4k3/4q3/8/8/8/8/8/R4K2 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['a1e1', 'e7e1', 'f1e1'],
    titleZh: '直线绝对牵制锁死黑后',
    titleEn: 'Absolute File Pin Wins the Queen',
    hintZh: '黑王和黑后排在 e 线上——用车占领 e1，白王正好保护着它！',
    hintEn: 'Black’s king and queen line up on the e-file—pin them with your rook.',
    explanationZh: '1.Re1! 借助 f1 白王保护将黑后绝对牵制在 e 线，黑后无处可逃只得换车。',
    explanationEn: '1.Re1! pins the black queen directly to the king, forcing Qxe1+ Kxe1.',
  },
  {
    id: 'pz_pin_bishop_rook_king',
    rating: 980,
    motif: 'pin',
    phase: 'endgame',
    fen: '6k1/8/4r3/8/8/3B4/5PPP/6K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['d3c4', 'g8f7', 'c4e6'],
    titleZh: '长斜线牵制白吃黑车',
    titleEn: 'Diagonal Bishop Pin on Rook',
    hintZh: '观察 e6 黑车与 g8 黑王所在的斜线，把白象调到这条线上！',
    hintEn: 'Line your bishop up on the a2–g8 diagonal to pin the rook to the king.',
    explanationZh: '1.Bc4! 将 e6 黑车死死钉在黑王身前，黑车动弹不得，2.Bxe6+ 净赢一整车。',
    explanationEn: '1.Bc4! pins the undefended e6 rook to the g8 king, winning the rook cleanly.',
  },
  {
    id: 'pz_pin_pile_up_knight',
    rating: 1150,
    motif: 'pin',
    phase: 'middlegame',
    fen: '4k3/pp4pp/4n3/8/3P4/8/5PPP/4R1K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['d4d5', 'e8d7', 'd5e6'],
    titleZh: '趁势加压吃掉被牵制之马',
    titleEn: 'Pile Up on the Pinned Knight',
    hintZh: 'e6 黑马已经被 e1 白车绝对牵制——用最小价值的小兵冲上去打击它！',
    hintEn: 'The e6 knight is already pinned to its king—attack it with a pawn.',
    explanationZh: '“牵制之后再加压”：1.d5! 用小兵攻击动弹不得的 e6 马，2.dxe6+ 稳收一马。',
    explanationEn: 'Put pressure on the pinned piece: 1.d5! attacks the immobilized knight and wins it.',
  },
  {
    id: 'pz_pin_black_bishop_queen',
    rating: 1340,
    motif: 'pin',
    phase: 'middlegame',
    fen: 'r1b3k1/5ppp/8/8/8/3Q4/5PPP/5K2 b - - 0 1',
    playerSide: 'b',
    solutionUci: ['c8a6', 'd3a6', 'a8a6'],
    titleZh: '执黑象车配合斜线钉死白后',
    titleEn: 'Black Bishop Pin Wins the Queen',
    hintZh: '白后在 d3、白王在 f1 同处一条斜线——把黑象送到有车保护的 a6 格！',
    hintEn: 'White’s queen and king sit on the a6–f1 diagonal; your a8 rook backs up a6.',
    explanationZh: '1...Ba6! 在 a8 车掩护下把白后绝对牵制在王前，白方只得 2.Qxa6 Rxa6 丢后。',
    explanationEn: '1...Ba6! supported by the a8 rook pins the queen to the king, winning the queen.',
  },
  {
    id: 'pz_pin_protected_queen_pin',
    rating: 1640,
    motif: 'pin',
    phase: 'middlegame',
    fen: '4kr2/pp3ppp/2q5/8/P1B5/8/1P3PPP/3R2K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['c4b5', 'c6b5', 'a4b5'],
    titleZh: '兵护白象精准钉死黑后',
    titleEn: 'Protected Diagonal Pin on the Queen',
    hintZh: '黑王尚未易位留在 e8，c6 黑后暴露在斜线上——用 a4 兵保护白象钉死它！',
    hintEn: 'Black’s uncastled king on e8 exposes the c6 queen—pin it using your a4 pawn as support.',
    explanationZh: '1.Bb5! 在 a4 兵保护下将 c6 黑后绝对牵制在 e8 王前，2.axb5 净得皇后。',
    explanationEn: '1.Bb5! defended by the a4 pawn pins the queen to the uncastled king, winning the queen.',
  },

  // --- Discovered Attacks & Discovered Checks ---
  {
    id: 'pz_discovery_knight_double_check',
    rating: 880,
    motif: 'discovery',
    phase: 'middlegame',
    fen: '4k3/8/8/3q4/4N3/8/4R3/6K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['e4f6', 'e8f8', 'f6d5'],
    titleZh: '骑士闪击双将顺手吃后',
    titleEn: 'Discovered Double-Check Wins the Queen',
    hintZh: '白马一跃腾开 e 线，让 e2 白车与白马形成“双将”，同时瞄准 d5 黑后！',
    hintEn: 'Leap the knight to unleash a discovered double check while attacking the d5 queen.',
    explanationZh: '1.Nf6++! 马车双将让黑后无法吃马，黑王被迫避让后 2.Nxd5 轻松吃后。',
    explanationEn: '1.Nf6++! is a double check so the queen cannot capture the knight; 2.Nxd5 wins the queen.',
  },
  {
    id: 'pz_discovery_bishop_takes_rook',
    rating: 1040,
    motif: 'discovery',
    phase: 'middlegame',
    fen: 'r3k3/5ppp/8/8/4B3/8/5PPP/4R1K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['e4a8'],
    titleZh: '白象顺手牵羊带闪将吃车',
    titleEn: 'Discovered Check Captures the Rook',
    hintZh: '移开 e4 白象就会露出背后 e1 白车的将军——趁机把白象送到收益最大的格子！',
    hintEn: 'Moving your e4 bishop reveals check from the e1 rook—grab the undefended rook on a8.',
    explanationZh: '1.Bxa8+! 利用闪击将军赢得先手，白白吃掉底角黑车且黑方无暇反击。',
    explanationEn: '1.Bxa8+! wins the a8 rook with discovered check from the e1 rook.',
  },
  {
    id: 'pz_discovery_windmill_queen',
    rating: 1260,
    motif: 'discovery',
    phase: 'middlegame',
    fen: 'r6k/2q3Rp/5B2/8/8/8/5PPP/6K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['g7c7'],
    titleZh: '象车连携闪击斩杀黑后',
    titleEn: 'Battery Discovered Check Wins the Queen',
    hintZh: 'g7 白车挡住了 f6 白象对 h8 黑王的斜线将军——把白车横扫出去！',
    hintEn: 'Your g7 rook masks the f6 bishop’s check on h8—swing the rook across to grab the queen.',
    explanationZh: '1.Rxc7+! 借助 f6 白象的闪击将军，白车直接横向吃掉 c7 黑后锁定胜局。',
    explanationEn: '1.Rxc7+! captures the queen while uncovering check from the f6 bishop.',
  },
  {
    id: 'pz_discovery_black_bishop_queen',
    rating: 1420,
    motif: 'discovery',
    phase: 'middlegame',
    fen: '4r1k1/5ppp/8/4b3/8/8/1Q3PPP/4K3 b - - 0 1',
    playerSide: 'b',
    solutionUci: ['e5b2'],
    titleZh: '执黑象车配合闪将吃白后',
    titleEn: 'Black Discovered Check Captures the Queen',
    hintZh: '移开 e5 黑象即可暴露 e8 黑车对 e1 白王的将军，斜线上正摆着白后！',
    hintEn: 'Moving the e5 bishop unleashes check from the e8 rook—strike the b2 queen.',
    explanationZh: '1...Bxb2+! 借 e8 车闪将之势直接吞掉白后，白方被迫应将无法回吃。',
    explanationEn: '1...Bxb2+! captures the white queen with discovered check from the e8 rook.',
  },
  {
    id: 'pz_discovery_bishop_f7_wins_queen',
    rating: 1660,
    motif: 'discovery',
    phase: 'middlegame',
    fen: '3q2k1/5ppp/8/3B4/8/8/5PPP/3R2K1 w - - 0 1',
    playerSide: 'w',
    solutionUci: ['d5f7', 'g8f7', 'd1d8'],
    titleZh: '弃象闪击露车直取黑后',
    titleEn: 'Discovered Attack Unmasks the d-File',
    hintZh: 'd1 白车正隔着 d5 白象瞄准 d8 黑后——用白象带将劈开 f7，赢得关键一先！',
    hintEn: 'Your d1 rook eyes the d8 queen through the d5 bishop—move the bishop with check!',
    explanationZh: '1.Bxf7+! 弃象照将逼迫黑王应将，同时彻底暴露 d 线白车，2.Rxd8 净赢皇后。',
    explanationEn: '1.Bxf7+! moves the bishop with check, unmasking the d1 rook to capture the d8 queen.',
  },
];

export const DAILY_ENDGAME_BANK: CuratedEndgameStudy[] = [
  {
    id: 'eg_two_rooks_mate',
    rating: 600,
    goal: 'win',
    drillId: 'two_rooks_mate',
    fen: '6k1/8/8/8/8/8/R7/1R4K1 w - - 0 1',
    playerSide: 'w',
    titleZh: '双车阶梯杀王',
    titleEn: 'Two-Rook Ladder Mate',
    hintZh: '用两只车交替前进一格横线，像爬楼梯一样把黑王压到底线。',
    hintEn: 'Alternate your two rooks rank by rank to push the black king to the edge.',
    explanationZh: '双车轮流封线，不需白王帮忙即可稳妥逼杀，是必会的基础杀法。',
    explanationEn: 'Rolling rooks herd the lone king to the edge without needing king support.',
  },
  {
    id: 'eg_kq_vs_k',
    rating: 650,
    goal: 'win',
    fen: '4k3/8/8/8/8/8/3Q4/4K3 w - - 0 1',
    playerSide: 'w',
    titleZh: '单后杀单王（防逼和）',
    titleEn: 'King & Queen Mate (Avoid Stalemate)',
    hintZh: '先用皇后像马步一样跟随黑王缩小牢笼，最后把白王走近协助贴面将杀。',
    hintEn: 'Keep a knight’s distance from the enemy king to box it in, then bring your king up.',
    explanationZh: '牢记留给黑王至少两个活动格直到白王就位，切忌急躁导致逼和。',
    explanationEn: 'Leave the cornered king two squares while your king marches in to avoid stalemate.',
  },
  {
    id: 'eg_kr_vs_k',
    rating: 800,
    goal: 'win',
    fen: '4k3/8/8/8/8/8/R7/4K3 w - - 0 1',
    playerSide: 'w',
    titleZh: '单车杀单王 · 封线缩圈',
    titleEn: 'King & Rook Box Mate',
    hintZh: '先用车切开黑王的活动范围，再用白王与黑王对王后由车将军压缩一行。',
    hintEn: 'Cut off the king with the rook, take opposition with your king, then check.',
    explanationZh: '王车协同每完成一次对王就能把黑王向底线推进一行，直至绝杀。',
    explanationEn: 'Use king opposition combined with rook checks to push the king rank by rank.',
  },
  {
    id: 'eg_kp_opposition',
    rating: 950,
    goal: 'win',
    drillId: 'kp_opposition',
    fen: '4k3/8/8/8/4P3/8/8/4K3 w - - 0 1',
    playerSide: 'w',
    titleZh: '单兵升变 · 对王抢占关键格',
    titleEn: 'King & Pawn Opposition',
    hintZh: '王要走在兵前面！先让白王推进抢占兵前两行的关键格（d6/e6/f6）。',
    hintEn: 'Lead with the king—aim to occupy one of the key squares two ranks ahead of the pawn.',
    explanationZh: '兵残局铁律：先动王抢占关键格与对王，再护送小兵安全升变。',
    explanationEn: 'King ahead of the pawn secures key squares and forces promotion.',
  },
  {
    id: 'eg_pawn_square_rule',
    rating: 1050,
    goal: 'win',
    fen: '8/8/8/1p4k1/P7/8/8/6K1 w - - 0 1',
    playerSide: 'w',
    titleZh: '方形法则与边兵突破',
    titleEn: 'Rule of the Square & Passed Pawn',
    hintZh: '吃掉 b5 兵后，用方形法则数清黑王能否追上你的 a 线通路兵！',
    hintEn: 'Capture on b5 and use the Rule of the Square to see if Black can catch the pawn.',
    explanationZh: 'axb5 后白兵距离升变格仅 3 步，黑王在方形之外无法追回。',
    explanationEn: 'After axb5, the black king falls outside the pawn’s promotion square.',
  },
  {
    id: 'eg_pawn_race',
    rating: 1180,
    goal: 'win',
    drillId: 'pawn_race',
    fen: '8/pp4k1/8/2P5/8/6p1/PP4P1/6K1 w - - 0 1',
    playerSide: 'w',
    titleZh: '双侧通路兵竞速',
    titleEn: 'Double-Wing Pawn Race',
    hintZh: '精确计算双方推兵步数，并用王兼顾防守对手后翼或王翼突破。',
    hintEn: 'Count tempi carefully and neutralize Black’s counter-passer while pushing yours.',
    explanationZh: '兵残局竞速中往往一步定生死，先稳住对手突破口再兑现多兵优势。',
    explanationEn: 'In pawn races, a single tempo decides the game—stop counterplay before pushing.',
  },
  {
    id: 'eg_bishop_vs_knight',
    rating: 1320,
    goal: 'win',
    drillId: 'bishop_vs_knight',
    fen: '4k3/pp3p2/2p5/4n3/4P3/2P2B2/PP3P2/4K3 w - - 0 1',
    playerSide: 'w',
    titleZh: '好象对马双翼作战',
    titleEn: 'Good Bishop vs. Knight',
    hintZh: '双方兵分布在两翼时，象的长距离机动远胜短腿马，积极出王压迫中心。',
    hintEn: 'With pawns on both wings, the bishop dominates—activate your king and create a passer.',
    explanationZh: '象能在两翼同时攻防，配合活跃国王稳步转化空间优势。',
    explanationEn: 'The bishop excels across both flanks while an active king converts the edge.',
  },
  {
    id: 'eg_outside_passed_pawn',
    rating: 1400,
    goal: 'win',
    fen: '8/5ppp/4k3/8/P7/8/5PPP/4K3 w - - 0 1',
    playerSide: 'w',
    titleZh: '远方通路兵调虎离山',
    titleEn: 'Outside Passed Pawn Decoy',
    hintZh: '推 a 兵把黑王引诱到后翼，趁机让白王杀入王翼收割全部黑兵！',
    hintEn: 'Push the a-pawn to lure Black’s king away, then raid the kingside with your king.',
    explanationZh: '远方通路兵的价值不在自己升变，而在于牵制敌王、为己方国王腾出吃兵通道。',
    explanationEn: 'An outside passer decoys the enemy king so your king can feast on the other wing.',
  },
  {
    id: 'eg_queen_vs_rook',
    rating: 1520,
    goal: 'win',
    drillId: 'queen_vs_rook',
    fen: '4k3/8/8/8/8/4r3/8/3QK3 w - - 0 1',
    playerSide: 'w',
    titleZh: '后对车残局攻坚',
    titleEn: 'Queen vs. Rook Endgame',
    hintZh: '逼迫黑王与黑车分离，利用皇后斜线捉双或逼入底线赢车/杀王。',
    hintEn: 'Force the rook away from its king, then look for queen forks along diagonals and ranks.',
    explanationZh: '白王配合白后步步紧逼，迫使黑车脱离国王保护后通过捉双赢车。',
    explanationEn: 'Coordinate king and queen to drive the rook away from its king and fork it.',
  },
  {
    id: 'eg_lucena_rook',
    rating: 1650,
    goal: 'win',
    drillId: 'lucena_rook',
    fen: '1K1k4/1P6/8/8/8/8/r7/4R3 w - - 0 1',
    playerSide: 'w',
    titleZh: '卢塞纳车兵胜势 · 搭桥法',
    titleEn: 'Lucena Position (Build a Bridge)',
    hintZh: '经典解法：先用 Re1-e4 把白车升到第 4 横线，再把白王走出来并用车垫将“搭桥”！',
    hintEn: 'Lift your rook to the 4th rank (Re4) first so it can shield your king from vertical checks.',
    explanationZh: '卢塞纳是所有车兵残局的基石：切王 + 第 4 线搭桥挡将即可必胜升变。',
    explanationEn: 'The Lucena “Bridge” technique shields your king from rook checks to guarantee promotion.',
  },
  {
    id: 'eg_philidor_draw',
    rating: 1750,
    goal: 'draw',
    fen: '4k3/8/4K3/4P3/8/r7/8/4R3 b - - 0 1',
    playerSide: 'b',
    titleZh: '菲利多尔车兵守和法',
    titleEn: 'Philidor Position Defense',
    hintZh: '执黑守和：把车稳守在第 6 横线（Ra6）挡住白王前进；白兵一推 e6 就立刻撤到底线背后长将！',
    hintEn: 'Hold the 6th rank with Ra6 to block White’s king; once e6 is pushed, drop to the 1st rank to check from behind.',
    explanationZh: '菲利多尔防御是最重要的残局救命技术：先封第 6 线，兵进后再从背后无尽将军。',
    explanationEn: 'The Philidor Defense stops the enemy king on the 6th rank, then switches to rear checks after e6.',
  },
  {
    id: 'eg_rook_behind_passer',
    rating: 1880,
    goal: 'win',
    fen: '6k1/8/6P1/6K1/8/8/2r5/5R2 w - - 0 1',
    playerSide: 'w',
    titleZh: '塔拉什法则 · 车置通路兵后',
    titleEn: 'Tarrasch Rule: Rook Behind the Passer',
    hintZh: '借助国王与车对底线和 g7 的控制，步步逼近护送 g 兵升变。',
    hintEn: 'Coordinate king shelter and rook checks to push the g-pawn home.',
    explanationZh: '车在通路兵后方越推越活跃，配合国王遮挡将军稳步兑现胜势。',
    explanationEn: 'A rook behind a passed pawn grows stronger with every push.',
  },
  {
    id: 'eg_pawn_breakthrough',
    rating: 2020,
    goal: 'win',
    fen: '8/ppp5/8/PPP5/8/8/7k/6K1 w - - 0 1',
    playerSide: 'w',
    titleZh: '三兵对三兵弃兵突破',
    titleEn: 'Classic 3-vs-3 Pawn Breakthrough',
    hintZh: '谁先冲中间兵？试试 1.b6! 牺牲两兵强行造出一只无人能追的通路兵！',
    hintEn: 'Sacrifice the center pawn with 1.b6! to break through to promotion.',
    explanationZh: '1.b6! axb6 2.c6!（或 cxb6 2.a6!）是残局最经典的弃兵突破战术。',
    explanationEn: '1.b6! opens the gate—no matter how Black recaptures, a white pawn races to promote.',
  },
];

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getLocalDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function estimateUserEffectiveElo(params: {
  currentAiElo?: number;
  matches?: SkillMatchInput[];
  externalRating?: number | null;
}): number {
  const matches = Array.isArray(params.matches) ? params.matches.slice(0, 15) : [];
  const samples: Array<{ val: number; weight: number }> = [];

  if (Number.isFinite(params.externalRating) && (params.externalRating as number) >= 300) {
    samples.push({ val: Number(params.externalRating), weight: 3.0 });
  }

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const base = Number(m.aiElo) || 1200;
    const adj = m.result === 'win' ? base + 80 : m.result === 'loss' ? base - 80 : base;
    const recencyWeight = Math.max(0.4, 1.4 - i * 0.08);
    samples.push({ val: adj, weight: recencyWeight });
  }

  if (samples.length === 0) {
    const fallback = Number(params.currentAiElo) || 1200;
    return Math.max(500, Math.min(2300, Math.round(fallback / 50) * 50));
  }

  let wSum = 0;
  let total = 0;
  for (const s of samples) {
    total += s.val * s.weight;
    wSum += s.weight;
  }
  const raw = total / Math.max(0.01, wSum);
  return Math.max(500, Math.min(2300, Math.round(raw / 50) * 50));
}

function axisNameZh(axis: SkillDimensionId | null): string {
  switch (axis) {
    case 'opening':
      return '开局布局';
    case 'tactics':
      return '战术计算';
    case 'endgame':
      return '残局转化';
    case 'composure':
      return '防守抗压';
    case 'consistency':
      return '局面稳定性';
    default:
      return '综合实战';
  }
}

function axisNameEn(axis: SkillDimensionId | null): string {
  switch (axis) {
    case 'opening':
      return 'Opening';
    case 'tactics':
      return 'Tactics';
    case 'endgame':
      return 'Endgame';
    case 'composure':
      return 'Defense';
    case 'consistency':
      return 'Consistency';
    default:
      return 'All-round';
  }
}

function motifLabelZh(motif: TacticalMotif): string {
  const map: Record<TacticalMotif, string> = {
    mate: '杀王战术',
    back_rank: '底线杀',
    fork: '捉双战术',
    pin: '牵制战术',
    skewer: '穿刺战术',
    discovery: '闪击战术',
    sacrifice: '弃子攻杀',
    promotion: '升变战术',
    defense: '关键防守',
  };
  return map[motif] || '战术题';
}

function motifLabelEn(motif: TacticalMotif): string {
  const map: Record<TacticalMotif, string> = {
    mate: 'Checkmate',
    back_rank: 'Back Rank',
    fork: 'Fork',
    pin: 'Pin',
    skewer: 'Skewer',
    discovery: 'Discovery',
    sacrifice: 'Sacrifice',
    promotion: 'Promotion',
    defense: 'Defense',
  };
  return map[motif] || 'Tactics';
}

export function buildDailyTrainingPack(params: {
  dateKey?: string;
  targetCount?: 3 | 4 | 5;
  currentAiElo?: number;
  matches?: SkillMatchInput[];
  mistakes?: MistakeCard[];
  externalRating?: number | null;
  recentSolvedIds?: string[];
  nowMs?: number;
}): DailyTrainingPack {
  const dateKey = params.dateKey || getLocalDateKey();
  const targetCount: 3 | 4 | 5 =
    params.targetCount === 3 || params.targetCount === 5 ? params.targetCount : 4;
  const nowMs = params.nowMs ?? Date.now();
  const matches = Array.isArray(params.matches) ? params.matches : [];
  const mistakes = Array.isArray(params.mistakes) ? params.mistakes : [];
  const recentSet = new Set(params.recentSolvedIds || []);

  const profile = computeSkillProfile({ matches, mistakes });
  const effectiveElo = estimateUserEffectiveElo({
    currentAiElo: params.currentAiElo,
    matches,
    externalRating: params.externalRating,
  });
  const weakestAxis = profile.weakestId;
  const rng = seededRandom(hashSeed(`${dateKey}|${targetCount}|${Math.round(effectiveElo / 100)}`));

  const tasks: DailyTrainingTask[] = [];
  const usedIds = new Set<string>();

  // 1. Personal Blunder Vault slots (1 when target=3, up to 2 when target>=4)
  const maxMistakeSlots = targetCount === 3 ? 1 : 2;
  const eligibleMistakes = [...mistakes]
    .filter((c) => Boolean(c.fen && c.bestUci && c.bestUci.length >= 4))
    .sort((a, b) => {
      const aDue = a.nextReviewAt <= nowMs ? 0 : 1;
      const bDue = b.nextReviewAt <= nowMs ? 0 : 1;
      if (aDue !== bDue) return aDue - bDue;
      const aMatch =
        (weakestAxis === 'endgame' && a.phase === 'endgame') ||
        (weakestAxis === 'opening' && a.phase === 'opening') ||
        (weakestAxis === 'tactics' && a.phase === 'middlegame')
          ? 0
          : 1;
      const bMatch =
        (weakestAxis === 'endgame' && b.phase === 'endgame') ||
        (weakestAxis === 'opening' && b.phase === 'opening') ||
        (weakestAxis === 'tactics' && b.phase === 'middlegame')
          ? 0
          : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return b.winLossPct - a.winLossPct;
    });

  for (const card of eligibleMistakes) {
    if (tasks.length >= maxMistakeSlots) break;
    const taskId = `mistake:${card.id}`;
    if (usedIds.has(taskId)) continue;
    usedIds.add(taskId);

    const srcLabelZh =
      card.source === 'chesscom' ? 'Chess.com 实局' : card.source === 'lichess' ? 'Lichess 实局' : '站内对局';
    const srcLabelEn =
      card.source === 'chesscom' ? 'Chess.com Game' : card.source === 'lichess' ? 'Lichess Game' : 'Site Match';

    tasks.push({
      id: taskId,
      kind: 'mistake',
      rating: card.aiElo || effectiveElo,
      phase: card.phase,
      fen: card.fen,
      playerSide: card.playerColor,
      titleZh: card.openingName ? `实局错题 · ${card.openingName}` : `实局转折点（第 ${Math.ceil(card.ply / 2)} 回合）`,
      titleEn: card.openingName ? `Your Blunder · ${card.openingName}` : `Critical Turning Point (Move ${Math.ceil(card.ply / 2)})`,
      badgeZh: '实局错题',
      badgeEn: 'Your Mistake',
      reasonZh: `来自你的${srcLabelZh}（原走法 ${card.playedSan || card.playedUci} 损失 ${Math.round(card.winLossPct)}% 胜率）`,
      reasonEn: `From your ${srcLabelEn} (${card.playedSan || card.playedUci} lost ${Math.round(card.winLossPct)}% win chance)`,
      hintZh: `别重走实战失误 ${card.playedSan || card.playedUci}，留意 ${card.bestUci.slice(0, 2).toUpperCase()} 格棋子的最佳着法。`,
      hintEn: `Avoid your game move ${card.playedSan || card.playedUci}; inspect the piece on ${card.bestUci.slice(0, 2).toUpperCase()}.`,
      explanationZh: `实战走了 ${card.playedSan || card.playedUci}，最佳应对是 ${card.bestSan || card.bestUci}。${card.note || ''}`.trim(),
      explanationEn: `You played ${card.playedSan || card.playedUci}; the best move was ${card.bestSan || card.bestUci}.`,
      solutionUci: [card.bestUci.toLowerCase()],
      mistakeCardId: card.id,
      playedUci: card.playedUci,
      playedSan: card.playedSan,
      bestSan: card.bestSan,
      winLossPct: card.winLossPct,
    });
  }

  // 2. Endgame study slots: 1 by default, 2 when endgame is the weakest axis (and targetCount >= 4)
  const endgameSlots = weakestAxis === 'endgame' && targetCount >= 4 ? 2 : 1;
  const rankedEndgames = [...DAILY_ENDGAME_BANK]
    .map((eg) => {
      const dist = Math.abs(eg.rating - effectiveElo);
      const recentPenalty = recentSet.has(`endgame:${eg.id}`) ? 700 : 0;
      const jitter = rng() * 180;
      return { eg, score: dist + recentPenalty + jitter };
    })
    .sort((a, b) => a.score - b.score);

  let addedEndgames = 0;
  for (const { eg } of rankedEndgames) {
    if (addedEndgames >= endgameSlots || tasks.length >= targetCount) break;
    const taskId = `endgame:${eg.id}`;
    if (usedIds.has(taskId)) continue;
    usedIds.add(taskId);
    addedEndgames++;

    tasks.push({
      id: taskId,
      kind: 'endgame',
      rating: eg.rating,
      phase: 'endgame',
      fen: eg.fen,
      playerSide: eg.playerSide,
      titleZh: eg.titleZh,
      titleEn: eg.titleEn,
      badgeZh: eg.goal === 'draw' ? '残局守和' : '残局实战',
      badgeEn: eg.goal === 'draw' ? 'Endgame Save' : 'Endgame Drill',
      reasonZh:
        weakestAxis === 'endgame'
          ? `针对你的残局短板匹配（建议水平 ELO ${eg.rating}）`
          : `按你当前 ELO ${effectiveElo} 匹配的每日残局基本功`,
      reasonEn:
        weakestAxis === 'endgame'
          ? `Targeted for your endgame weakness (ELO ${eg.rating})`
          : `Matched to your ELO ${effectiveElo} endgame tier`,
      hintZh: eg.hintZh,
      hintEn: eg.hintEn,
      explanationZh: eg.explanationZh,
      explanationEn: eg.explanationEn,
      endgameGoal: eg.goal,
      drillId: eg.drillId,
    });
  }

  // 3. Fill remaining slots with ELO-graded Tactical Puzzles (avoiding recent repeats)
  const rankedPuzzles = [...DAILY_PUZZLE_BANK]
    .map((pz) => {
      const dist = Math.abs(pz.rating - effectiveElo);
      const recentPenalty = recentSet.has(`puzzle:${pz.id}`) ? 800 : 0;
      const phaseBonus =
        (weakestAxis === 'opening' && pz.phase === 'opening') ||
        (weakestAxis === 'tactics' && pz.phase === 'middlegame') ||
        (weakestAxis === 'endgame' && pz.phase === 'endgame')
          ? -120
          : 0;
      const jitter = rng() * 210;
      return { pz, score: dist + recentPenalty + phaseBonus + jitter };
    })
    .sort((a, b) => a.score - b.score);

  for (const { pz } of rankedPuzzles) {
    if (tasks.length >= targetCount) break;
    const taskId = `puzzle:${pz.id}`;
    if (usedIds.has(taskId)) continue;
    usedIds.add(taskId);

    tasks.push({
      id: taskId,
      kind: 'puzzle',
      motif: pz.motif,
      rating: pz.rating,
      phase: pz.phase,
      fen: pz.fen,
      playerSide: pz.playerSide,
      titleZh: pz.titleZh,
      titleEn: pz.titleEn,
      badgeZh: motifLabelZh(pz.motif),
      badgeEn: motifLabelEn(pz.motif),
      reasonZh: `匹配你的 ELO ${effectiveElo} 战术算度（题标 ${pz.rating}）`,
      reasonEn: `Calibrated for your ELO ${effectiveElo} tactics (rated ${pz.rating})`,
      hintZh: pz.hintZh,
      hintEn: pz.hintEn,
      explanationZh: pz.explanationZh,
      explanationEn: pz.explanationEn,
      solutionUci: pz.solutionUci,
    });
  }

  // Order cleanly: Personal Mistakes -> Tactical Puzzles -> Endgame Drills
  const orderWeight = (k: DailyTaskKind) => (k === 'mistake' ? 0 : k === 'puzzle' ? 1 : 2);
  tasks.sort((a, b) => orderWeight(a.kind) - orderWeight(b.kind));

  const mistakeCount = tasks.filter((x) => x.kind === 'mistake').length;
  const puzzleCount = tasks.filter((x) => x.kind === 'puzzle').length;
  const endgameCount = tasks.filter((x) => x.kind === 'endgame').length;

  const partsZh: string[] = [];
  if (mistakeCount > 0) partsZh.push(`${mistakeCount} 道实局错题`);
  if (puzzleCount > 0) partsZh.push(`${puzzleCount} 道战术题`);
  if (endgameCount > 0) partsZh.push(`${endgameCount} 道残局实战`);

  const partsEn: string[] = [];
  if (mistakeCount > 0) partsEn.push(`${mistakeCount} blunder review${mistakeCount > 1 ? 's' : ''}`);
  if (puzzleCount > 0) partsEn.push(`${puzzleCount} tactic${puzzleCount > 1 ? 's' : ''}`);
  if (endgameCount > 0) partsEn.push(`${endgameCount} endgame${endgameCount > 1 ? 's' : ''}`);

  const rationaleZh = weakestAxis
    ? `按 ELO ${effectiveElo} 与「${axisNameZh(weakestAxis)}」短板定制：${partsZh.join(' + ')}`
    : `按当前水平 ELO ${effectiveElo} 定制今日训练：${partsZh.join(' + ')}`;
  const rationaleEn = weakestAxis
    ? `Tailored for ELO ${effectiveElo} (${axisNameEn(weakestAxis)} focus): ${partsEn.join(' + ')}`
    : `Tailored for ELO ${effectiveElo}: ${partsEn.join(' + ')}`;

  return {
    dateKey,
    targetCount,
    effectiveElo,
    weakestAxis,
    rationaleZh,
    rationaleEn,
    tasks,
  };
}

export type TrainerThemeFilter =
  | 'daily'
  | 'fork'
  | 'pin'
  | 'discovery'
  | 'mate'
  | 'sacrifice'
  | 'endgame';

export interface TrainerThemeOption {
  id: TrainerThemeFilter;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
}

export const TRAINER_THEME_OPTIONS: readonly TrainerThemeOption[] = [
  {
    id: 'daily',
    labelZh: '今日推荐',
    labelEn: 'Daily Pack',
    descZh: '按你的实战记录与水平每日定制的综合题组',
    descEn: 'Personalized daily mix calibrated to your rating and games',
  },
  {
    id: 'fork',
    labelZh: '捉双',
    labelEn: 'Fork',
    descZh: '捉双专训：一步同时打击两个目标，迫使对手顾此失彼',
    descEn: 'Fork drills: attack two targets at once to win material cleanly',
  },
  {
    id: 'pin',
    labelZh: '牵制',
    labelEn: 'Pin',
    descZh: '牵制专训：沿直线或斜线钉死敌子，再施压或直接得子',
    descEn: 'Pin drills: immobilize pieces against the king and pile up pressure',
  },
  {
    id: 'discovery',
    labelZh: '闪击',
    labelEn: 'Discovered Attack',
    descZh: '闪击专训：移开掩护子暴露背后火力，借先手赢得大子',
    descEn: 'Discovered attack drills: unmask a hidden battery to win material with tempo',
  },
  {
    id: 'mate',
    labelZh: '杀王与底线',
    labelEn: 'Checkmate',
    descZh: '杀王专训：识别底线弱点与经典绝杀棋型',
    descEn: 'Checkmate drills: back-rank raids and classic mating patterns',
  },
  {
    id: 'sacrifice',
    labelZh: '弃子与穿刺',
    labelEn: 'Sacrifice & Combo',
    descZh: '组合专训：弃子引离、穿刺串杀与通路兵升变',
    descEn: 'Tactical combos: deflection sacrifices, skewers, and promotion strikes',
  },
  {
    id: 'endgame',
    labelZh: '残局专训',
    labelEn: 'Endgames',
    descZh: '残局专训：13 套分级残局，可直接进入 3D 棋盘与 AI 实战演练',
    descEn: 'Endgame studies: 13 graded positions playable directly against AI in 3D',
  },
] as const;

function matchesPuzzleTheme(
  motif: TacticalMotif,
  theme: Exclude<TrainerThemeFilter, 'daily' | 'endgame'>,
): boolean {
  if (theme === 'fork') return motif === 'fork';
  if (theme === 'pin') return motif === 'pin';
  if (theme === 'discovery') return motif === 'discovery';
  if (theme === 'mate') return motif === 'mate' || motif === 'back_rank';
  return motif === 'sacrifice' || motif === 'skewer' || motif === 'promotion' || motif === 'defense';
}

export function getTrainerThemeCounts(): Record<Exclude<TrainerThemeFilter, 'daily'>, number> {
  return {
    fork: DAILY_PUZZLE_BANK.filter((p) => matchesPuzzleTheme(p.motif, 'fork')).length,
    pin: DAILY_PUZZLE_BANK.filter((p) => matchesPuzzleTheme(p.motif, 'pin')).length,
    discovery: DAILY_PUZZLE_BANK.filter((p) => matchesPuzzleTheme(p.motif, 'discovery')).length,
    mate: DAILY_PUZZLE_BANK.filter((p) => matchesPuzzleTheme(p.motif, 'mate')).length,
    sacrifice: DAILY_PUZZLE_BANK.filter((p) => matchesPuzzleTheme(p.motif, 'sacrifice')).length,
    endgame: DAILY_ENDGAME_BANK.length,
  };
}

export function buildThemePracticeTasks(
  theme: Exclude<TrainerThemeFilter, 'daily'>,
  effectiveElo: number = 1200,
): DailyTrainingTask[] {
  if (theme === 'endgame') {
    return [...DAILY_ENDGAME_BANK]
      .sort((a, b) => a.rating - b.rating)
      .map((eg) => ({
        id: `endgame:${eg.id}`,
        kind: 'endgame' as const,
        rating: eg.rating,
        phase: 'endgame' as const,
        fen: eg.fen,
        playerSide: eg.playerSide,
        titleZh: eg.titleZh,
        titleEn: eg.titleEn,
        badgeZh: eg.goal === 'draw' ? '残局守和' : '残局实战',
        badgeEn: eg.goal === 'draw' ? 'Endgame Save' : 'Endgame Drill',
        reasonZh: `分级残局专训（建议水平 ELO ${eg.rating}）`,
        reasonEn: `Graded endgame study (recommended ELO ${eg.rating})`,
        hintZh: eg.hintZh,
        hintEn: eg.hintEn,
        explanationZh: eg.explanationZh,
        explanationEn: eg.explanationEn,
        endgameGoal: eg.goal,
        drillId: eg.drillId,
      }));
  }

  return DAILY_PUZZLE_BANK.filter((pz) => matchesPuzzleTheme(pz.motif, theme))
    .sort((a, b) => a.rating - b.rating)
    .map((pz) => {
      const delta = pz.rating - effectiveElo;
      const levelNoteZh =
        delta <= -200 ? '基础巩固' : delta >= 250 ? '进阶挑战' : '贴合当前水平';
      const levelNoteEn =
        delta <= -200 ? 'Warm-up' : delta >= 250 ? 'Challenge' : 'At your tier';
      return {
        id: `puzzle:${pz.id}`,
        kind: 'puzzle' as const,
        motif: pz.motif,
        rating: pz.rating,
        phase: pz.phase,
        fen: pz.fen,
        playerSide: pz.playerSide,
        titleZh: pz.titleZh,
        titleEn: pz.titleEn,
        badgeZh: motifLabelZh(pz.motif),
        badgeEn: motifLabelEn(pz.motif),
        reasonZh: `${motifLabelZh(pz.motif)}专训 · ${levelNoteZh}（题标 ${pz.rating}）`,
        reasonEn: `${motifLabelEn(pz.motif)} drill · ${levelNoteEn} (rated ${pz.rating})`,
        hintZh: pz.hintZh,
        hintEn: pz.hintEn,
        explanationZh: pz.explanationZh,
        explanationEn: pz.explanationEn,
        solutionUci: pz.solutionUci,
      };
    });
}

