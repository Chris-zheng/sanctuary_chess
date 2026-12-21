// Classic Opening & Trap Courses Library (Phase 4A)
//
// Pure, shared module defining curated mainstream openings, sharp variations,
// and common practical traps with move-by-move bilingual strategic notes,
// trap-specific warnings, middlegame transition plans, and SM-2 mastery tracking.
import { scheduleNextReview, type ReviewGrade, type SrsState } from './srs.ts';

export type OpeningCourseCategory = 'mainline' | 'tactical' | 'positional' | 'trap';

export interface OpeningTrapWarning {
  wrongUci: string;
  warningZh: string;
  warningEn: string;
}

export interface OpeningCourseStep {
  uci: string;
  san: string;
  noteZh: string;
  noteEn: string;
  hintZh?: string;
  hintEn?: string;
  traps?: OpeningTrapWarning[];
}

export interface OpeningCourse {
  id: string;
  eco: string;
  playerSide: 'w' | 'b';
  category: OpeningCourseCategory;
  recommendedElo: number;
  nameZh: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  middlegamePlanZh: string;
  middlegamePlanEn: string;
  steps: OpeningCourseStep[];
}

export interface OpeningCourseMastery extends SrsState {
  courseId: string;
  completions: number;
  perfectRuns: number;
  bestAccuracyPct: number;
  lastPlayedAt: number;
}

export const OPENING_COURSES: OpeningCourse[] = [
  // =========================================================================
  // WHITE COURSES (7)
  // =========================================================================
  {
    id: 'italian_giuoco_center',
    eco: 'C54',
    playerSide: 'w',
    category: 'mainline',
    recommendedElo: 1200,
    nameZh: '意大利开局 · 中心推进主线',
    nameEn: 'Italian Game · Classical Center Attack',
    taglineZh: '快速出子、瞄准 f7 弱点，并以 c3-d4 夺取强大中心。',
    taglineEn: 'Rapid development targeting f7, preparing c3 and d4 to seize the center.',
    middlegamePlanZh: '已完成经典中心争夺：优先完成短易位、将车移至 e1 压制中心直列，并留意 d5 推进或王翼子力集结。',
    middlegamePlanEn: 'Core opening setup complete: castle kingside, bring the rook to e1 to pressure the e-file, and prepare d5 or kingside piece activity.',
    steps: [
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '占领中心格 e4，为后与白格象打开斜线。',
        noteEn: 'Claims the e4 central square and opens lines for the queen and light-squared bishop.',
        hintZh: '从王前兵推进两格开始，直接抢占中心。',
        hintEn: 'Start by pushing the king pawn two squares to claim the center.',
      },
      {
        uci: 'e7e5',
        san: 'e5',
        noteZh: '黑方对称回应，争夺中心空间。',
        noteEn: 'Black mirrors in the center to contest d4.',
      },
      {
        uci: 'g1f3',
        san: 'Nf3',
        noteZh: '出动王翼马，同时攻击黑方未保护的 e5 兵。',
        noteEn: 'Develops the kingside knight with tempo against the undefended e5 pawn.',
        hintZh: '优先出动王翼轻子，攻击黑方 e5 兵。',
        hintEn: 'Develop your kingside minor piece while attacking e5.',
      },
      {
        uci: 'b8c6',
        san: 'Nc6',
        noteZh: '黑方出马自然守护 e5 兵。',
        noteEn: 'Black defends e5 cleanly while developing.',
      },
      {
        uci: 'f1c4',
        san: 'Bc4',
        noteZh: '意大利象落位 c4，直指黑方最脆弱的 f7 格。',
        noteEn: 'Places the Italian bishop on c4, aiming directly at Black’s vulnerable f7 square.',
        hintZh: '出动白格象，瞄准黑方王翼最脆弱的 f7 格。',
        hintEn: 'Develop your light-squared bishop aiming at f7.',
      },
      {
        uci: 'f8c5',
        san: 'Bc5',
        noteZh: '黑方同样把象置于活跃的 c5 斜线。',
        noteEn: 'Black mirrors with an active bishop on c5.',
      },
      {
        uci: 'c2c3',
        san: 'c3',
        noteZh: '为下一步 d4 中心突破提供坚实的兵链支撑，同时给白象留出撤退格。',
        noteEn: 'Prepares the d4 central strike with pawn support and gives the bishop a retreat.',
        hintZh: '先准备兵链支撑，再发起 d4 中心冲击（别急着直接送兵）。',
        hintEn: 'Prepare pawn support on the c-file before striking with d4.',
        traps: [
          {
            wrongUci: 'd2d4',
            warningZh: '现在直接 d4 稍早，黑方 exd4 后你难以用兵回吃占领中心；先走 c3 蓄力更稳。',
            warningEn: 'Pushing d4 immediately lets Black trade cleanly; prepare it with c3 first.',
          },
        ],
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '黑方出马反击 e4 兵。',
        noteEn: 'Black develops and counter-attacks your e4 pawn.',
      },
      {
        uci: 'd2d4',
        san: 'd4',
        noteZh: '果断冲击中心，攻击黑方 c5 象并强行打开局面！',
        noteEn: 'Strikes the center immediately, attacking the c5 bishop and seizing initiative!',
        hintZh: 'c3 已经就位，现在直接用后前兵冲击中心并赶走黑象。',
        hintEn: 'With c3 ready, push your d-pawn to challenge the center with tempo.',
      },
      {
        uci: 'e5d4',
        san: 'exd4',
        noteZh: '黑方被迫兑兵，白方下步可 c3xd4 建成双中心兵堡垒或推进 e5。',
        noteEn: 'Black captures; you can recapture cxd4 to build a dominant pawn center or push e5.',
      },
    ],
  },

  {
    id: 'ruy_lopez_morphy',
    eco: 'C78',
    playerSide: 'w',
    category: 'mainline',
    recommendedElo: 1400,
    nameZh: '西班牙开局 · 莫菲防御主谱',
    nameEn: 'Ruy Lopez · Morphy Defense Mainline',
    taglineZh: '国际象棋史上最经典的战略开局，持续向黑方中心施加压力。',
    taglineEn: 'The most enduring strategic opening, building lasting pressure on Black’s center.',
    middlegamePlanZh: '白方已完成王翼安全易位：接下来计划 c3 + Re1 + d4 稳步争夺中心，并将 b1 马经 d2-f1 调往王翼 g3。',
    middlegamePlanEn: 'King is castled safely: follow up with Re1, c3, and d4 to claim the center, then maneuver Nb1-d2-f1-g3.',
    steps: [
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '占据中心格 e4，开启开放性对局。',
        noteEn: 'Claims central space with e4.',
        hintZh: '王前兵进两格抢占中心。',
        hintEn: 'Push the king pawn two squares.',
      },
      {
        uci: 'e7e5',
        san: 'e5',
        noteZh: '黑方占据 e5。',
        noteEn: 'Black responds symmetrically with e5.',
      },
      {
        uci: 'g1f3',
        san: 'Nf3',
        noteZh: '出马攻 e5，加快王翼出子。',
        noteEn: 'Develops the knight and pressures e5.',
        hintZh: '王翼出马攻击 e5 兵。',
        hintEn: 'Develop your kingside knight to attack e5.',
      },
      {
        uci: 'b8c6',
        san: 'Nc6',
        noteZh: '黑方出马护兵。',
        noteEn: 'Black defends e5 with Nc6.',
      },
      {
        uci: 'f1b5',
        san: 'Bb5',
        noteZh: '西班牙象落位 b5，间接牵制并施压保护 e5 的黑马。',
        noteEn: 'The Ruy Lopez bishop pressures the defender of e5.',
        hintZh: '把白格象出到能够直接施压 c6 黑马的格子。',
        hintEn: 'Develop the light-squared bishop to pressure the knight on c6.',
      },
      {
        uci: 'a7a6',
        san: 'a6',
        noteZh: '黑方走莫菲防御，迫使白象表态。',
        noteEn: 'Black plays the Morphy Defense, questioning the bishop.',
      },
      {
        uci: 'b5a4',
        san: 'Ba4',
        noteZh: '冷静后撤一格保留双象优势与斜线压力，不急着兑换。',
        noteEn: 'Retreats one square to keep the bishop pair and ongoing diagonal pressure.',
        hintZh: '保留西班牙象的威慑力，不要急着吃马，向后撤一格保持牵制线。',
        hintEn: 'Preserve the bishop rather than trading—retreat one square along the diagonal.',
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '黑方出马反击 e4 兵。',
        noteEn: 'Black develops and attacks e4.',
      },
      {
        uci: 'e1g1',
        san: 'O-O',
        noteZh: '直接短易位！看似送 e4 兵，实则若黑吃兵白有 Re1 反杀夺回中心。',
        noteEn: 'Castles calmly! If Black grabs e4, Re1 regains the pawn with a strong central attack.',
        hintZh: '不必被动死守 e4，先完成王车易位，准备用 Re1 控制 e 线。',
        hintEn: 'Don’t defend passively—castle kingside to bring the rook into the e-file.',
      },
      {
        uci: 'f8e7',
        san: 'Be7',
        noteZh: '黑方稳健出象准备易位，白方接下来走 Re1 保护 e4 并部署 c3-d4。',
        noteEn: 'Black develops sensibly toward castling; White follows with Re1 and c3-d4.',
      },
    ],
  },

  {
    id: 'queens_gambit_declined',
    eco: 'D37',
    playerSide: 'w',
    category: 'positional',
    recommendedElo: 1300,
    nameZh: '后翼弃兵 · 经典阵地施压',
    nameEn: 'Queen’s Gambit · Classical Pressure',
    taglineZh: '以侧翼 c4 兵撬动黑方中心，赢得长期空间与子力主动权。',
    taglineEn: 'Undermine Black’s central d5 pawn from the flank to secure lasting space.',
    middlegamePlanZh: '后翼弃兵标准结构已成型：继续出动白格象与短易位，利用 c 线半开放列或中心 e4 推进扩大阵地优势。',
    middlegamePlanEn: 'Classical QGD structure ready: finish kingside development, castle, and press along the c-file or prepare an e4 break.',
    steps: [
      {
        uci: 'd2d4',
        san: 'd4',
        noteZh: '占据稳固的中心格 d4，后自然保护该兵。',
        noteEn: 'Claims d4 with natural queen protection.',
        hintZh: '从后前兵推进两格开局。',
        hintEn: 'Open by pushing the queen pawn two squares.',
      },
      {
        uci: 'd7d5',
        san: 'd5',
        noteZh: '黑方顶住中心，防止白方轻易走出 e4。',
        noteEn: 'Black anchors the center on d5.',
      },
      {
        uci: 'c2c4',
        san: 'c4',
        noteZh: '后翼弃兵！用侧翼兵攻击黑方 d5 中心兵；若黑吃掉，白可用 e3/e4 迅速夺回并控制全场。',
        noteEn: 'The Queen’s Gambit! Challenges d5 with a flank pawn to gain central superiority.',
        hintZh: '用 c 兵从侧翼冲击黑方的 d5 中心兵。',
        hintEn: 'Challenge Black’s d5 pawn using your c-pawn.',
      },
      {
        uci: 'e7e6',
        san: 'e6',
        noteZh: '黑方拒受弃兵，稳固 d5，但暂时封住了 c8 白格象。',
        noteEn: 'Black declines and reinforces d5 at the cost of blocking the c8 bishop.',
      },
      {
        uci: 'b1c3',
        san: 'Nc3',
        noteZh: '自然出动后翼马，进一步向 d5 和 e4 施压。',
        noteEn: 'Develops naturally, adding pressure onto d5 and controlling e4.',
        hintZh: '出动后翼马，加强对 d5 与 e4 中心格的控制。',
        hintEn: 'Develop your queenside knight to pressure d5 and e4.',
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '黑方出马协助控制中心。',
        noteEn: 'Black develops the kingside knight to support d5.',
      },
      {
        uci: 'c1g5',
        san: 'Bg5',
        noteZh: '将黑格象出至 g5 牵制 f6 马，同时让 e3 不会挡住它的出路！',
        noteEn: 'Pins the f6 knight before closing the chain with e3!',
        hintZh: '在走 e3 之前，先把黑格象出到兵链外面去牵制黑马。',
        hintEn: 'Develop your dark-squared bishop outside the pawn chain to pin the f6 knight.',
        traps: [
          {
            wrongUci: 'e2e3',
            warningZh: '先走 e3 会把自家 c1 黑格象关在兵链里面！先把象出到 g5 或 f4 再走 e3。',
            warningEn: 'Playing e3 first locks your c1 bishop inside the pawn chain—develop Bg5 first!',
          },
        ],
      },
      {
        uci: 'f8e7',
        san: 'Be7',
        noteZh: '黑方出象解除牵制。',
        noteEn: 'Black breaks the pin calmly.',
      },
      {
        uci: 'e2e3',
        san: 'e3',
        noteZh: '稳固 d4 中心兵，同时打开白格象出路准备短易位。',
        noteEn: 'Solidifies d4 and frees the light-squared bishop for kingside castling.',
        hintZh: '现在黑格象已在链外，推进王前兵一格稳固中心并释放白格象。',
        hintEn: 'Now that Bg5 is outside the chain, play e3 to solidify d4 and free your light-squared bishop.',
      },
      {
        uci: 'e8g8',
        san: 'O-O',
        noteZh: '黑方短易位，白方下步 Nf3 + Bd3 + O-O 即可展开优雅的阵地压制。',
        noteEn: 'Black castles; follow with Nf3, Bd3, and O-O for a harmonious middlegame.',
      },
    ],
  },

  {
    id: 'london_system_core',
    eco: 'D02',
    playerSide: 'w',
    category: 'positional',
    recommendedElo: 1000,
    nameZh: '伦敦体系 · 稳健金字塔阵型',
    nameEn: 'London System · Solid Pyramid Setup',
    taglineZh: '极易上手且容错率高，几乎可应对黑方任何布局的通用武器。',
    taglineEn: 'A resilient, universal setup with clear middlegame plans against almost any defense.',
    middlegamePlanZh: '经典伦敦金字塔（c3-d4-e3 + Bf4）已经搭建完毕：接下来短易位并把马植入 e5 前哨，相机发起王翼攻势。',
    middlegamePlanEn: 'The London pyramid (c3-d4-e3 + Bf4) is complete: castle, plant a knight on the e5 outpost, and build a kingside attack.',
    steps: [
      {
        uci: 'd2d4',
        san: 'd4',
        noteZh: '稳健占领中心 d4 格。',
        noteEn: 'Claims central space with d4.',
        hintZh: '后前兵进两格开始伦敦体系。',
        hintEn: 'Start the London System with d4.',
      },
      {
        uci: 'd7d5',
        san: 'd5',
        noteZh: '黑方对称占据中心。',
        noteEn: 'Black mirrors with d5.',
      },
      {
        uci: 'c1f4',
        san: 'Bf4',
        noteZh: '伦敦体系的灵魂着法：尽早把黑格象出到兵链外，控制关键的 e5 格。',
        noteEn: 'Signature move of the London: develops the dark-squared bishop outside the chain, controlling e5.',
        hintZh: '先将黑格象出到兵链外面，瞄准 e5 与 c7 斜线。',
        hintEn: 'Bring your dark-squared bishop out to control e5 before closing with e3.',
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '黑方出马争夺 e4 与 d5。',
        noteEn: 'Black develops the kingside knight.',
      },
      {
        uci: 'e2e3',
        san: 'e3',
        noteZh: '筑起稳固中心半壁，并释放白格象。',
        noteEn: 'Builds the first half of the pawn pyramid and frees the f1 bishop.',
        hintZh: '推进 e 兵一格，保护 d4 并打开白格象出路。',
        hintEn: 'Push the e-pawn one square to support d4.',
      },
      {
        uci: 'c7c5',
        san: 'c5',
        noteZh: '黑方反击 d4 中心，这是对付伦敦最常见挑战。',
        noteEn: 'Black challenges your d4 center—the most common test against the London.',
      },
      {
        uci: 'c2c3',
        san: 'c3',
        noteZh: '完成经典 c3-d4-e3 金字塔！即便黑方兑兵，白方也能稳固维持中心兵链。',
        noteEn: 'Completes the rock-solid c3-d4-e3 pyramid to hold the center.',
        hintZh: '用 c 兵补齐坚固的金字塔防线，保住 d4 中心。',
        hintEn: 'Complete the c3-d4-e3 pawn pyramid to reinforce d4.',
      },
      {
        uci: 'b8c6',
        san: 'Nc6',
        noteZh: '黑方继续增兵施压中心。',
        noteEn: 'Black develops and adds pressure to d4.',
      },
      {
        uci: 'b1d2',
        san: 'Nd2',
        noteZh: '后翼马出至 d2（不堵 c3 兵），支援 e4 并随时配合 Ngf3 争夺 e5 前哨。',
        noteEn: 'Develops the knight to d2, supporting e4 and coordinating with Nf3 for the e5 outpost.',
        hintZh: '把后翼马出到 d2 格，既不挡住 c 兵又能配合支援中心。',
        hintEn: 'Develop your queenside knight to d2 to support the center.',
      },
      {
        uci: 'e7e6',
        san: 'e6',
        noteZh: '双方稳步展开，接下来白方可 Ngf3 + Bd3 + O-O 抢占 e5 发起攻势。',
        noteEn: 'Black plays solidly; continue with Nf3, Bd3, and O-O to occupy e5.',
      },
    ],
  },

  {
    id: 'scotch_game_open',
    eco: 'C45',
    playerSide: 'w',
    category: 'tactical',
    recommendedElo: 1300,
    nameZh: '苏格兰开局 · 闪电开放中心',
    nameEn: 'Scotch Game · Immediate Central Clash',
    taglineZh: '第 3 步直接 d4 爆破中心，跳过冗长阵地战，迅速进入战术对攻。',
    taglineEn: 'Blow open the center on move 3 to sidestep slow theory and launch sharp tactics.',
    middlegamePlanZh: '中心已彻底打开：注意白方 e4 空间优势与活跃双象，尽快完成出子与易位，利用中心开放线打击黑王。',
    middlegamePlanEn: 'The center is wide open: capitalize on your e4 space advantage, develop your bishops actively, and target Black’s king.',
    steps: [
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '占领中心 e4 格。',
        noteEn: 'Claims central space with e4.',
        hintZh: '王前兵进两格开局。',
        hintEn: 'Start with e4.',
      },
      {
        uci: 'e7e5',
        san: 'e5',
        noteZh: '黑方回应 e5。',
        noteEn: 'Black mirrors with e5.',
      },
      {
        uci: 'g1f3',
        san: 'Nf3',
        noteZh: '出马施压 e5 兵。',
        noteEn: 'Develops and attacks e5.',
        hintZh: '出动王翼马攻击 e5。',
        hintEn: 'Develop the kingside knight to f3.',
      },
      {
        uci: 'b8c6',
        san: 'Nc6',
        noteZh: '黑方护兵。',
        noteEn: 'Black defends e5.',
      },
      {
        uci: 'd2d4',
        san: 'd4',
        noteZh: '苏格兰开局！毫不拖泥带水直接挑战黑方 e5 中心。',
        noteEn: 'The Scotch Game! Immediately challenges e5 to open lines.',
        hintZh: '第 3 步直接用 d 兵冲击黑方 e5 中心。',
        hintEn: 'Strike the center right away with d4.',
      },
      {
        uci: 'e5d4',
        san: 'exd4',
        noteZh: '黑方几乎必须吃掉 d4，避免中心被压垮。',
        noteEn: 'Black virtually must capture to avoid being cramped.',
      },
      {
        uci: 'f3d4',
        san: 'Nxd4',
        noteZh: '用马夺回中心兵，马占据极佳的中心控制点。',
        noteEn: 'Recaptures cleanly with the knight, seizing strong central presence.',
        hintZh: '用马回吃 d4 格的兵。',
        hintEn: 'Recapture on d4 with your knight.',
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '黑方出马反击白方未受保护的 e4 兵！',
        noteEn: 'Black develops and immediately attacks your undefended e4 pawn!',
      },
      {
        uci: 'd4c6',
        san: 'Nxc6',
        noteZh: '精准反击！先兑掉黑马破坏其后翼兵型，下步 e5 借先手赶马夺势。',
        noteEn: 'Sharp response! Trades on c6 to damage Black’s structure, preparing e5 with tempo.',
        hintZh: '先吃掉 c6 上的黑马（破坏黑方兵型），别急着退回被动防守。',
        hintEn: 'Capture on c6 first to damage Black’s pawn structure and prepare e5 with tempo.',
      },
      {
        uci: 'b7c6',
        san: 'bxc6',
        noteZh: '黑方被迫形成叠兵；白方紧接着可走 e5 或 Bd3 顺势掌握主动。',
        noteEn: 'Black accepts doubled c-pawns; follow up with e5 or Bd3 for initiative.',
      },
    ],
  },

  {
    id: 'stafford_trap_defense',
    eco: 'C42',
    playerSide: 'w',
    category: 'trap',
    recommendedElo: 1200,
    nameZh: '斯塔福德弃兵陷阱 · 冷静破飞刀',
    nameEn: 'Refuting the Stafford Gambit Trap',
    taglineZh: '实战超常见的“网红弃兵飞刀”，记住关键两步防线即可白赚一兵反客为主。',
    taglineEn: 'Neutralize the popular Stafford Gambit tricks and emerge a clean pawn ahead.',
    middlegamePlanZh: '飞刀已被彻底化解，白方净多一兵且王翼稳固：及时 Be2 + O-O 巩固安全，逐步兑子把多兵优势兑现成胜势。',
    middlegamePlanEn: 'The gambit tricks are neutralized and you are a clean pawn up: play Be2 and O-O, trade pieces, and convert your extra pawn.',
    steps: [
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '标准王前兵开局。',
        noteEn: 'Standard king pawn opening.',
        hintZh: '先走 e4 占领中心。',
        hintEn: 'Start with e4.',
      },
      {
        uci: 'e7e5',
        san: 'e5',
        noteZh: '黑方应对 e5。',
        noteEn: 'Black plays e5.',
      },
      {
        uci: 'g1f3',
        san: 'Nf3',
        noteZh: '出马攻 e5。',
        noteEn: 'Attacks e5 with Nf3.',
        hintZh: '王翼马出到 f3 攻击 e5。',
        hintEn: 'Develop Nf3 attacking e5.',
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '俄罗斯防御（彼得罗夫防御），黑方反攻 e4。',
        noteEn: 'Petrov’s Defense—Black counterattacks e4.',
      },
      {
        uci: 'f3e5',
        san: 'Nxe5',
        noteZh: '吃掉 e5 兵，检验黑方意图。',
        noteEn: 'Captures the e5 pawn.',
        hintZh: '用马直接吃掉黑方 e5 兵。',
        hintEn: 'Capture the undefended e5 pawn with your knight.',
      },
      {
        uci: 'b8c6',
        san: 'Nc6',
        noteZh: '警报！这就是斯塔福德弃兵飞刀，黑方故意弃兵换取疯狂的快攻线路。',
        noteEn: 'Alert! The Stafford Gambit—Black sacrifices a pawn for venomous tactical traps.',
      },
      {
        uci: 'e5c6',
        san: 'Nxc6',
        noteZh: '坦然兑掉黑马，收下多余的一兵，不让黑方白赚先手。',
        noteEn: 'Accepts the trade cleanly to keep the extra pawn.',
        hintZh: '不要退马丢节奏，直接兑掉 c6 黑马收下多兵。',
        hintEn: 'Trade knights on c6 instead of retreating passively.',
      },
      {
        uci: 'd7c6',
        san: 'dxc6',
        noteZh: '黑方打开象和后的斜线，准备用 Bc5 + Ng4 猛扑 f2！',
        noteEn: 'Black opens lines for the bishop and queen, eyeing Bc5 and Ng4 against f2!',
      },
      {
        uci: 'd2d3',
        san: 'd3',
        noteZh: '破飞刀核心神招！稳固 e4 兵的同时，用后和象封死黑方 Ng4 跳入陷阱。',
        noteEn: 'The cold-blooded refutation! Reinforces e4 and lets Be2/Be3 blunt Black’s f2 attack.',
        hintZh: '稳住 e4 兵并给 c1 象开路——推进 d 兵一格是最克制飞刀的稳健着法。',
        hintEn: 'Solidify e4 and open the c1 bishop with a calm d3 push.',
        traps: [
          {
            wrongUci: 'e4e5',
            warningZh: '贪进 e5 会落入黑方 Ne4 + Bc5 猛攻 f2 的经典飞刀陷阱！先走 d3 稳固阵地。',
            warningEn: 'Pushing e5 walks straight into Ne4 + Bc5 traps against f2! Play the solid d3 first.',
          },
        ],
      },
      {
        uci: 'f8c5',
        san: 'Bc5',
        noteZh: '黑象瞄准 f2，但白方接下来 Be2（防 Ng4）+ O-O 就能轻松化解所有攻势并净多一兵。',
        noteEn: 'Black eyes f2, but Be2 (stopping Ng4) followed by O-O safely consolidates your extra pawn.',
      },
    ],
  },

  {
    id: 'englund_gambit_refute',
    eco: 'A40',
    playerSide: 'w',
    category: 'trap',
    recommendedElo: 1100,
    nameZh: '英格兰德弃兵陷阱 · 精准反制',
    nameEn: 'Refuting the Englund Gambit Trap',
    taglineZh: '专治 1.d4 e5 恶意偷袭，避开丢车/底线杀陷阱，开局直接建立大优。',
    taglineEn: 'Punish 1.d4 e5 without falling for the classic b2 rook or back-rank mate traps.',
    middlegamePlanZh: '你已避开英格兰德所有致命陷阱并保持中心主动：接下来出白格象、短易位，利用巨大出子领先惩罚黑方早出的皇后。',
    middlegamePlanEn: 'Every trap avoided with a huge lead in development: finish kingside development, castle, and exploit Black’s exposed queen.',
    steps: [
      {
        uci: 'd2d4',
        san: 'd4',
        noteZh: '常规后前兵开局。',
        noteEn: 'Standard queen pawn opening.',
        hintZh: '先走 d4 占据中心。',
        hintEn: 'Open with d4.',
      },
      {
        uci: 'e7e5',
        san: 'e5',
        noteZh: '英格兰德弃兵！黑方企图用套路偷袭后翼和底线。',
        noteEn: 'The Englund Gambit! Black hopes to lure you into queen-raid traps.',
      },
      {
        uci: 'd4e5',
        san: 'dxe5',
        noteZh: '毫不客气吃掉白送的中心兵。',
        noteEn: 'Accept the free central pawn without hesitation.',
        hintZh: '直接吃掉黑方送上门的 e5 兵。',
        hintEn: 'Capture the free pawn on e5.',
      },
      {
        uci: 'b8c6',
        san: 'Nc6',
        noteZh: '黑方出马攻 e5。',
        noteEn: 'Black attacks e5.',
      },
      {
        uci: 'g1f3',
        san: 'Nf3',
        noteZh: '自然出马保护 e5 兵。',
        noteEn: 'Develops naturally while defending e5.',
        hintZh: '出动王翼马守护 e5 兵。',
        hintEn: 'Defend e5 while developing your kingside knight.',
      },
      {
        uci: 'd8e7',
        san: 'Qe7',
        noteZh: '黑后强压 e5，准备下步 Qb4+ 捉象又捉 b2！',
        noteEn: 'Black’s queen piles onto e5, preparing Qb4+ to fork your bishop and b2!',
      },
      {
        uci: 'c1f4',
        san: 'Bf4',
        noteZh: '出象护住 e5 兵，诱使黑后走出 Qb4+。',
        noteEn: 'Develops the bishop to defend e5—we know the exact answer to Qb4+.',
        hintZh: '用黑格象保护 e5 兵。',
        hintEn: 'Develop your dark-squared bishop to defend e5.',
      },
      {
        uci: 'e7b4',
        san: 'Qb4+',
        noteZh: '陷阱来了！黑后将军并同时瞄准 f4 象和 b2 兵。',
        noteEn: 'Here comes the trap! Black checks while eyeing both Bf4 and the b2 pawn.',
      },
      {
        uci: 'f4d2',
        san: 'Bd2',
        noteZh: '反制妙手！用象垫将的同时反击黑后；哪怕黑后贪吃 b2，白方 Nc3 直接反杀大优！',
        noteEn: 'The crisp refutation! Interposes with tempo on the queen; if Qxb2, Nc3 traps Black in a huge development deficit.',
        hintZh: '把 f4 象撤回 d2 垫将并反捉黑后（不要用 Qd2 丢象，也不要慌张走 Nc3 丢象）。',
        hintEn: 'Retreat the f4 bishop to d2 to block the check and attack the queen.',
        traps: [
          {
            wrongUci: 'b1c3',
            warningZh: '走 Nc3 会直接白丢 f4 上的黑格象！把 f4 象退到 d2 垫将最稳。',
            warningEn: 'Nc3 drops your bishop on f4 for free! Block with Bd2 instead.',
          },
        ],
      },
      {
        uci: 'b4b2',
        san: 'Qxb2',
        noteZh: '黑后贪吃 b2 兵，现在白方走 Nc3 保住 a1 车并准备 Rb1 追杀黑后，胜势确立！',
        noteEn: 'Black grabs b2—play Nc3 next (protecting the rook on a1) followed by Rb1 for a crushing lead!',
      },
    ],
  },

  // =========================================================================
  // BLACK COURSES (7)
  // =========================================================================
  {
    id: 'scholars_mate_refute',
    eco: 'C20',
    playerSide: 'b',
    category: 'trap',
    recommendedElo: 900,
    nameZh: '反四步杀（学徒杀）· 惩罚早出后',
    nameEn: 'Refuting Scholar’s Mate · Punish Early Queen',
    taglineZh: '彻底终结新手期最头疼的四步杀偷袭，反赚多步出子先手。',
    taglineEn: 'Shut down early Qh5/Bc4 mate threats cleanly and seize a commanding development lead.',
    middlegamePlanZh: '白方早出皇后不仅没杀成，反而被你连续赶着跑！趁白方轻子还没出动，迅速出象短易位并用中心反击扩大优势。',
    middlegamePlanEn: 'White wasted multiple tempos moving the queen: finish developing your bishop, castle, and press in the center.',
    steps: [
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '白方以 e4 开局。',
        noteEn: 'White opens with e4.',
      },
      {
        uci: 'e7e5',
        san: 'e5',
        noteZh: '黑方正常抢占中心。',
        noteEn: 'Black claims the center with e5.',
        hintZh: '对称推进王前兵两格占领中心。',
        hintEn: 'Respond symmetrically with e5.',
      },
      {
        uci: 'd1h5',
        san: 'Qh5',
        noteZh: '警报！白方早出皇后，同时瞄准 e5 兵和 f7 格。',
        noteEn: 'Alert! White brings the queen out early, attacking e5 and eyeing f7.',
      },
      {
        uci: 'b8c6',
        san: 'Nc6',
        noteZh: '冷静出马先保护 e5 兵！切忌立刻走 g6 丢 e5 兵并被捉车！',
        noteEn: 'Calmly defends e5 first! Never rush g6 immediately or Qxe5+ forks your king and rook.',
        hintZh: '先保住 e5 兵（千万别急着推 g6 赶后，否则会丢兵又丢车）。',
        hintEn: 'Defend the e5 pawn first—do not push g6 yet or Qxe5+ wins your rook!',
        traps: [
          {
            wrongUci: 'g7g6',
            warningZh: '经典大坑！现在走 g6，白后 Qxe5+ 直接将军捉死你 h8 的车！必须先出 Nc6 保 e5。',
            warningEn: 'Classic blunder! Qxe5+ forks your king and the h8 rook! Play Nc6 first.',
          },
        ],
      },
      {
        uci: 'f1c4',
        san: 'Bc4',
        noteZh: '白方出象，下一步威胁 Qxf7# 直接将杀！',
        noteEn: 'White threatens Qxf7# checkmate on the very next move!',
      },
      {
        uci: 'g7g6',
        san: 'g6',
        noteZh: '现在 e5 已有保护，果断推 g6 切断白后杀线并逼退白后！',
        noteEn: 'Now that e5 is protected, g6 blocks the mate threat and kicks the queen with tempo!',
        hintZh: '现在 e5 已经安全，推兵一格挡住白后对 f7 的瞄准并赶走它。',
        hintEn: 'Now that e5 is safe, push the g-pawn to block f7 and kick the queen.',
        traps: [
          {
            wrongUci: 'g8f6',
            warningZh: '危险！Nf6 没挡住 f7 格，白后 Qxf7# 会立刻将杀你！必须用 g6 或 Qe7 防守 f7。',
            warningEn: 'Danger! Nf6 allows Qxf7# checkmate! Block the queen’s path with g6.',
          },
        ],
      },
      {
        uci: 'h5f3',
        san: 'Qf3',
        noteZh: '白后退至 f3，依然贼心不死瞄准 f7 格！',
        noteEn: 'White retreats to f3, renewing the Qxf7# checkmate threat!',
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '完美封堵！马既挡死了白后攻击 f7 的直线，又顺势完成了王翼出子。',
        noteEn: 'Perfect block! Develops the knight while slamming the f-file shut on White’s queen.',
        hintZh: '出动王翼马，挡住白后在 f 线上对 f7 的威胁。',
        hintEn: 'Develop your kingside knight to block the f-file threat on f7.',
      },
      {
        uci: 'g1e2',
        san: 'Ne2',
        noteZh: '白方只好补出子，但 f3 后挡住了自家马的好位置。',
        noteEn: 'White tries to catch up in development, awkwardly blocked by their own queen.',
      },
      {
        uci: 'f8g7',
        san: 'Bg7',
        noteZh: '侧翼堡垒象就位，下步短易位再推 d6/Nd4 反攻，黑方局面大优！',
        noteEn: 'Fianchetto the bishop, castle next, and seize the initiative with Nd4 or d6!',
        hintZh: '把黑格象放进刚腾出的 g7 堡垒格，准备安全短易位。',
        hintEn: 'Fianchetto your dark-squared bishop to g7 and prepare to castle.',
      },
    ],
  },

  {
    id: 'italian_fried_liver_defense',
    eco: 'C57',
    playerSide: 'b',
    category: 'trap',
    recommendedElo: 1200,
    nameZh: '双马煎肝陷阱 · 反击化解',
    nameEn: 'Defending the Fried Liver Attack',
    taglineZh: '破解业余赛场杀伤力最强的 Ng5 煎肝进攻，用 Na5 反夺主动权。',
    taglineEn: 'Neutralize White’s ferocious 4.Ng5 attack cleanly with 5...Na5.',
    middlegamePlanZh: '你用弃一兵换取了极佳的出子领先与反击节奏：紧接着推 h6 赶马、出象易位，在中心向白王施压。',
    middlegamePlanEn: 'For one pawn you gain strong activity and initiative: follow up with h6, c6/Bd6, and rapid castling.',
    steps: [
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '白方 e4 开局。',
        noteEn: 'White opens with e4.',
      },
      {
        uci: 'e7e5',
        san: 'e5',
        noteZh: '黑方占据中心。',
        noteEn: 'Black mirrors with e5.',
        hintZh: '走 e5 争夺中心。',
        hintEn: 'Play e5.',
      },
      {
        uci: 'g1f3',
        san: 'Nf3',
        noteZh: '白方出马攻 e5。',
        noteEn: 'White attacks e5.',
      },
      {
        uci: 'b8c6',
        san: 'Nc6',
        noteZh: '黑方出马护兵。',
        noteEn: 'Black defends e5.',
        hintZh: '用后翼马保护 e5 兵。',
        hintEn: 'Defend e5 with Nc6.',
      },
      {
        uci: 'f1c4',
        san: 'Bc4',
        noteZh: '白方走意大利象。',
        noteEn: 'White plays the Italian Bishop.',
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '双马防御，主动反击 e4。',
        noteEn: 'Two Knights Defense, counterattacking e4.',
        hintZh: '出动王翼马走双马防御。',
        hintEn: 'Develop Nf6 to enter the Two Knights Defense.',
      },
      {
        uci: 'f3g5',
        san: 'Ng5',
        noteZh: '警报！白方双子齐聚直扑 f7 弱点，准备发动煎肝进攻！',
        noteEn: 'Alert! White piles two pieces onto f7, threatening Nxf7!',
      },
      {
        uci: 'd7d5',
        san: 'd5',
        noteZh: '唯一正解！立刻用 d5 兵切断白象对 f7 的斜线连接。',
        noteEn: 'The only good reply! Immediately slams the diagonal shut on White’s c4 bishop.',
        hintZh: '唯一防守思路：推后前兵两格，直接斩断白方 c4 象瞄准 f7 的斜线！',
        hintEn: 'Cut off the c4 bishop’s diagonal to f7 by pushing your d-pawn two squares!',
      },
      {
        uci: 'e4d5',
        san: 'exd5',
        noteZh: '白方吃兵并反捉 c6 黑马——千万别回吃 d5！',
        noteEn: 'White captures and attacks your c6 knight—do NOT recapture Nxd5!',
      },
      {
        uci: 'c6a5',
        san: 'Na5',
        noteZh: '精准反击妙手！闪避黑马的同时反捉 c4 白象，彻底瓦解煎肝攻势！',
        noteEn: 'The Polerio Defense! Sidesteps the fork and counterattacks the c4 bishop with tempo!',
        hintZh: '切忌用马回吃 d5（会遭 Nxf7 煎肝毁灭打击）！把 c6 马跳到边缘反捉白象。',
        hintEn: 'Do not recapture Nxd5 (which allows Nxf7)! Jump your c6 knight to the rim to attack the c4 bishop.',
        traps: [
          {
            wrongUci: 'f6d5',
            warningZh: '落入煎肝大坑！Nxd5 会遭到白方 Nxf7! Kxf7 Qf3+ 毁灭性双杀！改走 Na5 反捉白象。',
            warningEn: 'That walks straight into Nxf7! Kxf7 Qf3+ (the Fried Liver)! Play Na5 instead.',
          },
        ],
      },
    ],
  },

  {
    id: 'sicilian_najdorf_setup',
    eco: 'B90',
    playerSide: 'b',
    category: 'tactical',
    recommendedElo: 1500,
    nameZh: '西西里防御 · 纳道夫骨架',
    nameEn: 'Sicilian Defense · Najdorf Blueprint',
    taglineZh: '职业赛场胜率最高的非对称反击武器，用半开放 c 线与中心反扑争胜。',
    taglineEn: 'The ultimate fighting defense for Black, creating rich asymmetrical counterplay.',
    middlegamePlanZh: '纳道夫经典阵型已成型：根据白方第 6 步选择走 e5 或 e6，配合 Be7、O-O 及后翼 b5-Bb7 展开凌厉反击。',
    middlegamePlanEn: 'Najdorf blueprint established: respond with e5 or e6 depending on White’s 6th move, then mobilize b5, Bb7, and c-file counterplay.',
    steps: [
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '白方王前兵开局。',
        noteEn: 'White opens with e4.',
      },
      {
        uci: 'c7c5',
        san: 'c5',
        noteZh: '西西里防御！用侧翼兵换取中心兵权，打破对称格局。',
        noteEn: 'The Sicilian Defense! Fights for d4 asymmetrically with a flank pawn.',
        hintZh: '走 c5 进入西西里防御，从侧翼争夺 d4 格。',
        hintEn: 'Play c5 to contest d4 asymmetrically.',
      },
      {
        uci: 'g1f3',
        san: 'Nf3',
        noteZh: '白方准备开放式西西里。',
        noteEn: 'White prepares the Open Sicilian.',
      },
      {
        uci: 'd7d6',
        san: 'd6',
        noteZh: '稳固 e5 格并防止白方轻易推 e5 驱赶黑马。',
        noteEn: 'Controls e5 and opens the diagonal for the light-squared bishop.',
        hintZh: '推 d 兵一格控制 e5 格，为王翼马和白格象铺路。',
        hintEn: 'Push d6 to control e5 and free your c8 bishop.',
      },
      {
        uci: 'd2d4',
        san: 'd4',
        noteZh: '白方打开中心。',
        noteEn: 'White opens the center.',
      },
      {
        uci: 'c5d4',
        san: 'cxd4',
        noteZh: '用侧翼 c 兵换掉白方中心 d 兵，为黑方赢得宝贵的半开放 c 线！',
        noteEn: 'Trades your flank pawn for White’s central d-pawn and opens the c-file!',
        hintZh: '果断吃掉 d4 兵，用侧翼兵换取中心多数和半开放 c 线。',
        hintEn: 'Capture on d4 to win a central pawn majority and open the c-file.',
      },
      {
        uci: 'f3d4',
        san: 'Nxd4',
        noteZh: '白马回吃。',
        noteEn: 'White recaptures with the knight.',
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '出马先手攻击 e4 兵，逼白方回应。',
        noteEn: 'Develops with tempo against White’s e4 pawn.',
        hintZh: '出动王翼马反击白方 e4 兵。',
        hintEn: 'Develop your kingside knight to attack e4.',
      },
      {
        uci: 'b1c3',
        san: 'Nc3',
        noteZh: '白方自然护兵。',
        noteEn: 'White defends e4 with Nc3.',
      },
      {
        uci: 'a7a6',
        san: 'a6',
        noteZh: '纳道夫灵魂着法！全面封锁白方象马侵入 b5 格，并为后翼 b5 推进埋下伏笔！',
        noteEn: 'The iconic Najdorf move! Denies b5 to every White piece and prepares queenside expansion with b5.',
        hintZh: '走纳道夫最标志性的一步：控制 b5 格防止白方双象双马侵入。',
        hintEn: 'Play the signature Najdorf move controlling b5 and preparing b5 expansion.',
      },
    ],
  },

  {
    id: 'sicilian_dragon_setup',
    eco: 'B70',
    playerSide: 'b',
    category: 'tactical',
    recommendedElo: 1400,
    nameZh: '西西里防御 · 龙式侧翼堡垒',
    nameEn: 'Sicilian Defense · Dragon Fianchetto',
    taglineZh: '让 g7 堡垒象化作贯穿全盘的“龙息长斜线”，展开对攻盛宴。',
    taglineEn: 'Unleash the razor-sharp g7 bishop down the long dark-squared diagonal.',
    middlegamePlanZh: '“龙象”已蓄势待发：下一步 Bg7 + O-O，利用 c 线半开放列与 g7 龙象直指白方后翼展开猛烈反攻。',
    middlegamePlanEn: 'Dragon setup ready: play Bg7 and O-O, then unleash the g7 bishop and c-file rooks against White’s queenside.',
    steps: [
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '白方以 e4 开局。',
        noteEn: 'White opens with e4.',
      },
      {
        uci: 'c7c5',
        san: 'c5',
        noteZh: '走西西里防御争抢非对称主动权。',
        noteEn: 'Enters the Sicilian Defense.',
        hintZh: '推进 c5 兵进入西西里防御。',
        hintEn: 'Play c5 for the Sicilian Defense.',
      },
      {
        uci: 'g1f3',
        san: 'Nf3',
        noteZh: '白方出马。',
        noteEn: 'White develops Nf3.',
      },
      {
        uci: 'd7d6',
        san: 'd6',
        noteZh: '控制中心关键格 e5。',
        noteEn: 'Controls e5.',
        hintZh: '先推 d 兵一格稳住 e5。',
        hintEn: 'Play d6 to control e5.',
      },
      {
        uci: 'd2d4',
        san: 'd4',
        noteZh: '白方开放中心。',
        noteEn: 'White opens the center.',
      },
      {
        uci: 'c5d4',
        san: 'cxd4',
        noteZh: '换掉白方中心兵并打开 c 线。',
        noteEn: 'Captures to open the c-file.',
        hintZh: '吃掉 d4 兵打开半开放 c 线。',
        hintEn: 'Capture on d4.',
      },
      {
        uci: 'f3d4',
        san: 'Nxd4',
        noteZh: '白马回吃。',
        noteEn: 'White recaptures.',
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '先手出马进攻 e4 兵。',
        noteEn: 'Develops with tempo on e4.',
        hintZh: '王翼出马进攻 e4 兵。',
        hintEn: 'Attack e4 with Nf6.',
      },
      {
        uci: 'b1c3',
        san: 'Nc3',
        noteZh: '白方护兵。',
        noteEn: 'White defends e4.',
      },
      {
        uci: 'g7g6',
        san: 'g6',
        noteZh: '西西里龙式成型！为黑格象让出 g7 堡垒格，形成贯穿 a1-h8 的致命斜线火力。',
        noteEn: 'The Sicilian Dragon! Prepares Bg7 to fire laser-like down the a1-h8 diagonal.',
        hintZh: '推王翼 g 兵一格，为黑格象开辟 g7 堡垒斜线。',
        hintEn: 'Push g6 to fianchetto your dark-squared bishop on g7.',
      },
    ],
  },

  {
    id: 'caro_kann_classical',
    eco: 'B18',
    playerSide: 'b',
    category: 'positional',
    recommendedElo: 1200,
    nameZh: '卡罗-康防御 · 稳固中心反击',
    nameEn: 'Caro-Kann Defense · Classical Solidity',
    taglineZh: '坚若磐石的黑方堡垒，把白格象先送出兵链，残局兵型占尽便宜。',
    taglineEn: 'Rock-solid structure that frees the light-squared bishop early for superior endgames.',
    middlegamePlanZh: '卡罗-康最理想骨架已达成：接下来走 e6、Nd7、Ngf6 与 Be7 完成易位，随后用 c5 精准反击白方中心。',
    middlegamePlanEn: 'Ideal Caro-Kann structure reached: follow with e6, Nd7, Ngf6, and Be7, then strike White’s center with c5.',
    steps: [
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '白方以 e4 开局。',
        noteEn: 'White opens with e4.',
      },
      {
        uci: 'c7c6',
        san: 'c6',
        noteZh: '卡罗-康防御！准备下步 d5 挑战中心，同时保留 c8 象的自由通道。',
        noteEn: 'The Caro-Kann! Prepares d5 while keeping the c8 bishop free.',
        hintZh: '走 c6 准备 d5 冲击，同时不堵住自己的白格象。',
        hintEn: 'Play c6 to prepare d5 without blocking your c8 bishop.',
      },
      {
        uci: 'd2d4',
        san: 'd4',
        noteZh: '白方占据双中心兵。',
        noteEn: 'White builds a full pawn center.',
      },
      {
        uci: 'd7d5',
        san: 'd5',
        noteZh: '立刻反击 e4 中心，绝不让白方安逸扩张。',
        noteEn: 'Immediately challenges White’s e4 center.',
        hintZh: 'c6 已就位，直接推进 d5 兵挑战白方中心。',
        hintEn: 'Strike White’s center right away with d5.',
      },
      {
        uci: 'b1c3',
        san: 'Nc3',
        noteZh: '白方出马保护 e4。',
        noteEn: 'White defends e4 with Nc3.',
      },
      {
        uci: 'd5e4',
        san: 'dxe4',
        noteZh: '干脆兑掉中心兵，为黑方轻子腾出清晰出路。',
        noteEn: 'Clarifies the center and opens space for Black’s pieces.',
        hintZh: '吃掉 e4 兵简化中心，把白马引到中心格。',
        hintEn: 'Capture on e4 to open lines for your minor pieces.',
      },
      {
        uci: 'c3e4',
        san: 'Nxe4',
        noteZh: '白马回吃。',
        noteEn: 'White recaptures on e4.',
      },
      {
        uci: 'c8f5',
        san: 'Bf5',
        noteZh: '卡罗-康古典精华！先把白格象先手出到链外反捉白马，再从容走 e6。',
        noteEn: 'The Classical Caro-Kann gem! Develops the light-squared bishop with tempo before playing e6.',
        hintZh: '在走 e6 把白格象关起来之前，先把 c8 象出到能攻击白马的活跃格。',
        hintEn: 'Develop your light-squared bishop outside the pawn chain with tempo against the e4 knight.',
      },
      {
        uci: 'e4g3',
        san: 'Ng3',
        noteZh: '白马退守并反捉黑象。',
        noteEn: 'White retreats the knight and attacks your bishop.',
      },
      {
        uci: 'f5g6',
        san: 'Bg6',
        noteZh: '轻巧后撤一格保持对 b1-h7 斜线的控制，随后 e6 + Nd7 + Nf6 极其稳健！',
        noteEn: 'Tucks back one square keeping the b1-h7 diagonal—ready for e6, Nd7, and Nf6!',
        hintZh: '把象轻轻退后一格到 g6，保留关键长斜线。',
        hintEn: 'Retreat the bishop safely one square to g6.',
      },
    ],
  },

  {
    id: 'french_advance_counter',
    eco: 'C02',
    playerSide: 'b',
    category: 'positional',
    recommendedElo: 1300,
    nameZh: '法兰西防御 · c5 爆破中心链',
    nameEn: 'French Defense · Undermining the Chain',
    taglineZh: '面对白方 e5 空间推进，精准打击兵链基座 d4，展开猛烈反击。',
    taglineEn: 'Meet White’s e5 space grab by attacking the d4 base of the pawn chain.',
    middlegamePlanZh: '你已对白方 d4 兵链基座形成重兵合围：下一步走 Qb6 继续加压 d4 和 b2，配合 Bd7 或 Nh6-f5 拆毁白方中心。',
    middlegamePlanEn: 'Heavy pressure is mounted on White’s d4 base: follow up with Qb6, then Nh6-f5 or Bd7 to dismantle the pawn chain.',
    steps: [
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '白方以 e4 开局。',
        noteEn: 'White opens with e4.',
      },
      {
        uci: 'e7e6',
        san: 'e6',
        noteZh: '法兰西防御！以稳固的 e6 准备下步 d5 反击。',
        noteEn: 'The French Defense! Prepares d5 with rock-solid pawn support.',
        hintZh: '推王前兵一格进入法兰西防御。',
        hintEn: 'Play e6 to enter the French Defense.',
      },
      {
        uci: 'd2d4',
        san: 'd4',
        noteZh: '白方占据双中心兵。',
        noteEn: 'White takes the full center.',
      },
      {
        uci: 'd7d5',
        san: 'd5',
        noteZh: '直接向 e4 施压。',
        noteEn: 'Challenges e4 immediately.',
        hintZh: '推进 d5 兵挑战白方 e4 中心。',
        hintEn: 'Challenge White’s center with d5.',
      },
      {
        uci: 'e4e5',
        san: 'e5',
        noteZh: '白方走推进变例，试图用空间锁死黑方王翼。',
        noteEn: 'The Advance Variation—White grabs space on the kingside.',
      },
      {
        uci: 'c7c5',
        san: 'c5',
        noteZh: '法兰西核心反击准则！立刻攻击白方兵链基座 d4，绝不给白方喘息时间。',
        noteEn: 'The golden rule of the French! Immediately strike the base of White’s pawn chain on d4.',
        hintZh: '攻击白方兵链的根基 d4 格——用你的 c 兵立刻发起冲击！',
        hintEn: 'Attack the base of White’s pawn chain on d4 with your c-pawn!',
      },
      {
        uci: 'c2c3',
        san: 'c3',
        noteZh: '白方补强 d4 基座。',
        noteEn: 'White reinforces d4.',
      },
      {
        uci: 'b8c6',
        san: 'Nc6',
        noteZh: '继续向 d4 增压，不放过任何动摇中心的机会。',
        noteEn: 'Piles more pressure onto d4.',
        hintZh: '出动后翼马继续向 d4 格施压。',
        hintEn: 'Develop Nc6 to add another attacker to d4.',
      },
      {
        uci: 'g1f3',
        san: 'Nf3',
        noteZh: '白方出马护 d4。',
        noteEn: 'White develops and defends d4.',
      },
      {
        uci: 'd8b6',
        san: 'Qb6',
        noteZh: '黑后登场三路夹击 d4 并顺带牵制白方 c1 象（护着 b2 兵）！',
        noteEn: 'Triple-attacks d4 while tying White’s c1 bishop down to defending b2!',
        hintZh: '把皇后出到 b6，同时施压 d4 兵与白方未保护的 b2 兵！',
        hintEn: 'Bring your queen to b6 to pressure both d4 and b2!',
      },
    ],
  },

  {
    id: 'kings_indian_classic',
    eco: 'E62',
    playerSide: 'b',
    category: 'tactical',
    recommendedElo: 1400,
    nameZh: '古印度防御 · 王翼蓄势反攻',
    nameEn: 'King’s Indian Defense · Dynamic Counterattack',
    taglineZh: '先让白方看似占据大片中心，实则借堡垒象与 e5/f5 蓄力掀起王翼风暴。',
    taglineEn: 'Let White build a broad center, then counterattack fiercely with e5 and a kingside storm.',
    middlegamePlanZh: '古印度反击阵型就位：下一步立刻走 e5 冲击中心；若白方推 d5 锁死中心，则毫不犹豫用 Ne8 + f5 发动王翼攻王风暴！',
    middlegamePlanEn: 'King’s Indian setup complete: strike with e5 next; if White locks the center with d5, launch a kingside storm with Ne8 and f5!',
    steps: [
      {
        uci: 'd2d4',
        san: 'd4',
        noteZh: '白方以 d4 开局。',
        noteEn: 'White opens with d4.',
      },
      {
        uci: 'g8f6',
        san: 'Nf6',
        noteZh: '灵活出马控制 e4 与 d5，暂不暴露兵型意图。',
        noteEn: 'Flexible development controlling e4 and d5.',
        hintZh: '先出王翼马控制中心。',
        hintEn: 'Develop Nf6 to control e4 and d5.',
      },
      {
        uci: 'c2c4',
        san: 'c4',
        noteZh: '白方扩张中心与后翼空间。',
        noteEn: 'White grabs queenside and central space.',
      },
      {
        uci: 'g7g6',
        san: 'g6',
        noteZh: '准备把黑格象放进 g7 堡垒格，远距离狙击白方中心。',
        noteEn: 'Prepares the signature g7 fianchetto to target White’s center from afar.',
        hintZh: '推进 g 兵一格，准备侧翼堡垒象。',
        hintEn: 'Push g6 to fianchetto your dark-squared bishop.',
      },
      {
        uci: 'b1c3',
        san: 'Nc3',
        noteZh: '白方准备搭建 e4+d4 庞大中心。',
        noteEn: 'White prepares to build a broad e4+d4 center.',
      },
      {
        uci: 'f8g7',
        san: 'Bg7',
        noteZh: '古印度灵魂象落位 g7，随时准备爆破白方 d4 中心。',
        noteEn: 'The powerhouse King’s Indian bishop takes command of the long dark diagonal.',
        hintZh: '把黑格象放入 g7 堡垒格。',
        hintEn: 'Place your dark-squared bishop on g7.',
      },
      {
        uci: 'e2e4',
        san: 'e4',
        noteZh: '白方占据宏大中心，但也留下了可被反击的靶子。',
        noteEn: 'White claims a big center—creating targets for your counterstrike.',
      },
      {
        uci: 'd7d6',
        san: 'd6',
        noteZh: '阻止白方推进 e5 赶马，同时为自己的 e5 反击铺路。',
        noteEn: 'Prevents e5 and prepares your own e5 central strike.',
        hintZh: '走 d6 阻止白方推 e5，并为下一步易位与 e5 反击做准备。',
        hintEn: 'Play d6 to stop e5 and prepare your own e5 break.',
      },
      {
        uci: 'g1f3',
        san: 'Nf3',
        noteZh: '白方稳步出子。',
        noteEn: 'White develops kingside pieces.',
      },
      {
        uci: 'e8g8',
        san: 'O-O',
        noteZh: '先行短易位把王藏入铁壁堡垒，下一步即可 e5 正式打响反攻号角！',
        noteEn: 'Tucks the king safely behind the fianchetto fortress—ready to unleash e5 next!',
        hintZh: '先完成王翼短易位确保王安全，再展开中心 e5 反击。',
        hintEn: 'Castle kingside first to secure your king before striking with e5.',
      },
    ],
  },
];

export function getOpeningCourseById(id: string | null | undefined): OpeningCourse | null {
  if (!id) return null;
  return OPENING_COURSES.find((c) => c.id === id) || null;
}

export function createInitialCourseMastery(courseId: string, nowMs = Date.now()): OpeningCourseMastery {
  return {
    courseId,
    easeFactor: 2.5,
    intervalDays: 0,
    repetitions: 0,
    lapses: 0,
    nextReviewAt: nowMs,
    lastReviewedAt: null,
    completions: 0,
    perfectRuns: 0,
    bestAccuracyPct: 0,
    lastPlayedAt: nowMs,
  };
}

/**
 * Updates an opening course's SM-2 mastery state based on mistake count during a completed run.
 */
export function recordOpeningCourseCompletion(
  existing: OpeningCourseMastery | undefined,
  courseId: string,
  playerMoveCount: number,
  mistakeCount: number,
  nowMs = Date.now(),
): OpeningCourseMastery {
  const base = existing ?? createInitialCourseMastery(courseId, nowMs);
  const totalAttempts = Math.max(1, playerMoveCount + mistakeCount);
  const accuracyPct = Math.round((Math.max(1, playerMoveCount) / totalAttempts) * 100);

  let grade: ReviewGrade;
  if (mistakeCount === 0) grade = 'easy';
  else if (mistakeCount === 1) grade = 'good';
  else if (mistakeCount <= 3) grade = 'hard';
  else grade = 'again';

  const srs = scheduleNextReview(base, grade, nowMs);
  return {
    courseId,
    ...srs,
    completions: base.completions + 1,
    perfectRuns: base.perfectRuns + (mistakeCount === 0 ? 1 : 0),
    bestAccuracyPct: Math.max(base.bestAccuracyPct, accuracyPct),
    lastPlayedAt: nowMs,
  };
}

export function isOpeningCourseDue(mastery: OpeningCourseMastery | undefined, nowMs = Date.now()): boolean {
  if (!mastery || mastery.completions === 0) return false;
  return mastery.nextReviewAt <= nowMs;
}
