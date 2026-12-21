// Top-GM Live Broadcasts & Curated Mastergames Library (Phase 4B)
//
// Pure shared module (zero node:* imports) usable verbatim by Express, Cloudflare Worker,
// Node unit tests, and the React browser client.
//
// Live Data Source:
//   Lichess Public Broadcasts API (no auth / API key required):
//     GET https://lichess.org/api/broadcast/top?page=1
//     GET https://lichess.org/api/broadcast/round/{roundId}.pgn
import { Chess } from 'chess.js';
import { LICHESS_USER_AGENT } from './lichess.ts';

export interface BroadcastFetchResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type BroadcastFetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<BroadcastFetchResponse>;

export interface MasterBroadcastRound {
  id: string;
  name: string;
  slug?: string;
  ongoing: boolean;
  finished: boolean;
  startsAt: number | null;
  url?: string;
}

export interface MasterBroadcastEvent {
  id: string;
  name: string;
  slug?: string;
  tier: number;
  description?: string;
  url?: string;
  ongoing: boolean;
  activeRoundId: string;
  rounds: MasterBroadcastRound[];
}

export interface MasterGameMove {
  ply: number;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  clock?: string;
  evalHint?: string;
  annotation?: string;
}

export interface MasterGameSummary {
  id: string;
  source: 'lichess_broadcast' | 'curated';
  event: string;
  eventEn?: string;
  round: string;
  date: string;
  white: string;
  black: string;
  whiteElo: number | null;
  blackElo: number | null;
  result: string;
  eco: string;
  opening: string;
  openingZh?: string;
  taglineZh?: string;
  taglineEn?: string;
  pgn: string;
  moveCount: number;
  ongoing?: boolean;
  keyPlies?: number[];
}

export interface CuratedMasterGameInput {
  id: string;
  eventZh: string;
  eventEn: string;
  round: string;
  date: string;
  white: string;
  black: string;
  whiteElo: number;
  blackElo: number;
  result: string;
  eco: string;
  openingZh: string;
  openingEn: string;
  taglineZh: string;
  taglineEn: string;
  keyPlies: number[];
  pgn: string;
}

const LICHESS_API_BASE = 'https://lichess.org';
const ROUND_ID_PATTERN = /^[a-zA-Z0-9_-]{4,24}$/;

export function isValidRoundId(raw: string): boolean {
  return ROUND_ID_PATTERN.test(raw.trim());
}

/**
 * Curated offline-ready collection of 8 iconic top-GM & World Championship mastergames.
 * Guarantees the Master Broadcast Theater works immediately even if upstream Lichess
 * broadcasts are offline or rate-limited.
 */
export const CURATED_MASTER_GAMES: CuratedMasterGameInput[] = [
  {
    id: 'curated_ding_nepo_2023_g6',
    eventZh: '2023 国际象棋世界冠军赛 · 第 6 局',
    eventEn: '2023 FIDE World Championship · Game 6',
    round: 'Round 6',
    date: '2023.04.16',
    white: 'Ding Liren',
    black: 'Ian Nepomniachtchi',
    whiteElo: 2788,
    blackElo: 2795,
    result: '1-0',
    eco: 'D02',
    openingZh: '伦敦体系（世界冠军赛经典杀局）',
    openingEn: 'London System (World Championship Classic)',
    taglineZh: '丁立人以稳健伦敦体系起手，第 41 步 d5! 弃车构筑教科书级王翼绝杀网。',
    taglineEn: 'Ding Liren turns a quiet London System into an unforgettable mating attack crowned by 41.d5!.',
    keyPlies: [29, 43, 63, 81, 87],
    pgn: `[Event "FIDE World Championship 2023"]
[Site "Astana KAZ"]
[Date "2023.04.16"]
[Round "6"]
[White "Ding, Liren"]
[Black "Nepomniachtchi, Ian"]
[Result "1-0"]
[WhiteElo "2788"]
[BlackElo "2795"]
[ECO "D02"]
[Opening "London System"]

1. d4 Nf6 2. Nf3 d5 3. Bf4 c5 4. e3 Nc6 5. Nbd2 cxd4 6. exd4 Bf5 7. c3 e6 8. Bb5 Bd6 9. Bxd6 Qxd6 10. O-O O-O 11. Re1 h6 12. Ne5 Ne7 13. a4 a6 14. Bf1 Nd7 15. Nxd7 Qxd7 16. a5 Qc7 17. Qf3 Rfc8 18. Ra3 Bg6 19. Nb3 Nc6 20. Qg3 Qe7 21. h4 Re8 22. Nc5 e5 23. Rb3 Nxa5 24. Rxe5 Qf6 25. Ra3 Nc4 26. Rxe8+ Rxe8 27. Bxc4 dxc4 28. Nxb7 Qb6 29. Nd6 Re1+ 30. Kh2 Qxb2 31. Nxc4 Qc1 32. Qb8+ Kh7 33. Qf4 Rh1+ 34. Kg3 Qg1 35. Ne3 Qh2+ 36. Kf3 Qxh4 37. Qxh4 Rxh4 38. Rxa6 Rh1 39. Ra3 Rc1 40. Rb3 Bd3 41. d5 Ra1 42. c4 Bg6 43. Rc3 Ra8 44. c5 1-0`,
  },
  {
    id: 'curated_carlsen_nepo_2021_g8',
    eventZh: '2021 国际象棋世界冠军赛 · 第 8 局',
    eventEn: '2021 FIDE World Championship · Game 8',
    round: 'Round 8',
    date: '2021.12.05',
    white: 'Magnus Carlsen',
    black: 'Ian Nepomniachtchi',
    whiteElo: 2856,
    blackElo: 2782,
    result: '1-0',
    eco: 'C43',
    openingZh: '彼得罗夫防御 · 卡尔森精准惩罚漏招',
    openingEn: "Petrov's Defense · Carlsen Punishes b5??",
    taglineZh: '卡尔森在平稳开局中持续施压，敏锐抓住黑方 21...b5?? 的双抽战术，行云流水收割后兵残局。',
    taglineEn: 'Carlsen maintains quiet pressure until 21...b5?? allows a lethal Qa3+ double attack.',
    keyPlies: [17, 42, 43, 45, 79],
    pgn: `[Event "FIDE World Championship 2021"]
[Site "Dubai UAE"]
[Date "2021.12.05"]
[Round "8"]
[White "Carlsen, Magnus"]
[Black "Nepomniachtchi, Ian"]
[Result "1-0"]
[WhiteElo "2856"]
[BlackElo "2782"]
[ECO "C43"]
[Opening "Petrov's Defense"]

1. e4 e5 2. Nf3 Nf6 3. d4 Nxe4 4. Bd3 d5 5. Nxe5 Nd7 6. Nxd7 Bxd7 7. Nd2 Nxd2 8. Bxd2 Bd6 9. O-O h5 10. Qe1+ Kf8 11. Bb4 Qe7 12. Bxd6 Qxd6 13. Qd2 Re8 14. Rae1 Rh6 15. Qg5 c6 16. Rxe8+ Bxe8 17. Re1 Qf6 18. Qe3 Bd7 19. h3 h4 20. c4 dxc4 21. Bxc4 b5 22. Qa3+ Kg8 23. Qxa7 Qd8 24. Bb3 Rd6 25. Re4 Be6 26. Bxe6 Rxe6 27. Rxe6 fxe6 28. Qc5 Qa5 29. Qxc6 Qe1+ 30. Kh2 Qxf2 31. Qxe6+ Kh7 32. Qe4+ Kg8 33. b3 Qxa2 34. Qe8+ Kh7 35. Qxb5 Qf2 36. Qe5 Qb2 37. Qe4+ Kg8 38. Qd3 Qf2 39. Qc3 Qf4+ 40. Kg1 Kh7 41. Qd3+ g6 42. Qd1 Qe3+ 43. Kh1 g5 44. d5 g4 45. hxg4 h3 46. Qf3 1-0`,
  },
  {
    id: 'curated_carlsen_karjakin_2016_tb4',
    eventZh: '2016 世界冠军赛快棋加赛 · 决胜第 4 局',
    eventEn: '2016 World Championship Tiebreak · Game 4',
    round: 'Tiebreak 4',
    date: '2016.11.30',
    white: 'Magnus Carlsen',
    black: 'Sergey Karjakin',
    whiteElo: 2853,
    blackElo: 2772,
    result: '1-0',
    eco: 'B54',
    openingZh: '西西里防御 · 50.Qh6+!! 绝杀卫冕',
    openingEn: 'Sicilian Defense · 50.Qh6+!! Championship Closer',
    taglineZh: '世界冠军赛历史上最华丽的收官之一：卡尔森压制黑王至底线，50.Qh6+!! 弃后一步逼杀。',
    taglineEn: 'One of the greatest finishes in title history: Carlsen seals his crown with the stunning queen sacrifice 50.Qh6+!!.',
    keyPlies: [39, 73, 95, 99],
    pgn: `[Event "World Championship Tiebreak 2016"]
[Site "New York USA"]
[Date "2016.11.30"]
[Round "4"]
[White "Carlsen, Magnus"]
[Black "Karjakin, Sergey"]
[Result "1-0"]
[WhiteElo "2853"]
[BlackElo "2772"]
[ECO "B54"]
[Opening "Sicilian Defense"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. f3 e5 6. Nb3 Be7 7. c4 a5 8. Be3 a4 9. Nc1 O-O 10. Nc3 Qa5 11. Qd2 Na6 12. Be2 Nc5 13. O-O Bd7 14. Rb1 Rfc8 15. b4 axb3 16. axb3 Qd8 17. Nd3 Ne6 18. Nb4 Bc6 19. Rfd1 h5 20. Bf1 h4 21. Qf2 Nd7 22. g3 Ra3 23. Bh3 Rca8 24. Nc2 R3a6 25. Nb4 Ra5 26. Nc2 b6 27. Rd2 Qc7 28. Rbd1 Bf8 29. gxh4 Nf4 30. Bxf4 exf4 31. Bxd7 Qxd7 32. Nb4 Ra3 33. Nxc6 Qxc6 34. Nb5 Rxb3 35. Nd4 Qxc4 36. Nxb3 Qxb3 37. Qe2 Be7 38. Kg2 Qe6 39. h5 Ra3 40. Rd3 Ra2 41. R3d2 Ra3 42. Rd3 Ra7 43. Rd5 Rc7 44. Qd2 Qf6 45. Rf5 Qh4 46. Rc1 Ra7 47. Qxf4 Ra2+ 48. Kh1 Qf2 49. Rc8+ Kh7 50. Qh6+ 1-0`,
  },
  {
    id: 'curated_kasparov_topalov_1999',
    eventZh: '1999 维克安泽超级赛 · 卡斯帕罗夫不朽名局',
    eventEn: "1999 Wijk aan Zee · Kasparov's Immortal",
    round: 'Round 4',
    date: '1999.01.20',
    white: 'Garry Kasparov',
    black: 'Veselin Topalov',
    whiteElo: 2812,
    blackElo: 2700,
    result: '1-0',
    eco: 'B07',
    openingZh: '皮尔茨防御 · 24.Rxd4!! 跨棋盘追王名局',
    openingEn: 'Pirc Defense · 24.Rxd4!! King Hunt Masterpiece',
    taglineZh: '卡斯帕罗夫双车连弃将托帕洛夫的黑王一路追杀至第一横线，堪称二十世纪最震撼的深度算杀。',
    taglineEn: 'Kasparov sacrifices both rooks starting with 24.Rxd4!! to drag Topalov’s king all the way down the board.',
    keyPlies: [47, 49, 57, 71, 87],
    pgn: `[Event "Hoogovens Group A 1999"]
[Site "Wijk aan Zee NED"]
[Date "1999.01.20"]
[Round "4"]
[White "Kasparov, Garry"]
[Black "Topalov, Veselin"]
[Result "1-0"]
[WhiteElo "2812"]
[BlackElo "2700"]
[ECO "B07"]
[Opening "Pirc Defense"]

1. e4 d6 2. d4 Nf6 3. Nc3 g6 4. Be3 Bg7 5. Qd2 c6 6. f3 b5 7. Nge2 Nbd7 8. Bh6 Bxh6 9. Qxh6 Bb7 10. a3 e5 11. O-O-O Qe7 12. Kb1 a6 13. Nc1 O-O-O 14. Nb3 exd4 15. Rxd4 c5 16. Rd1 Nb6 17. g3 Kb8 18. Na5 Ba8 19. Bh3 d5 20. Qf4+ Ka7 21. Rhe1 d4 22. Nd5 Nbxd5 23. exd5 Qd6 24. Rxd4 cxd4 25. Re7+ Kb6 26. Qxd4+ Kxa5 27. b4+ Ka4 28. Qc3 Qxd5 29. Ra7 Bb7 30. Rxb7 Qc4 31. Qxf6 Kxa3 32. Qxa6+ Kxb4 33. c3+ Kxc3 34. Qa1+ Kd2 35. Qb2+ Kd1 36. Bf1 Rd2 37. Rd7 Rxd7 38. Bxc4 bxc4 39. Qxh8 Rd3 40. Qa8 c3 41. Qa4+ Ke1 42. f4 f5 43. Kc1 Rd2 44. Qa7 1-0`,
  },
  {
    id: 'curated_fischer_spassky_1972_g6',
    eventZh: '1972 世纪之战世界冠军赛 · 第 6 局',
    eventEn: '1972 World Championship · Game 6',
    round: 'Round 6',
    date: '1972.07.23',
    white: 'Bobby Fischer',
    black: 'Boris Spassky',
    whiteElo: 2785,
    blackElo: 2660,
    result: '1-0',
    eco: 'D59',
    openingZh: '后翼弃兵 · 塔塔科夫变例阵地战典范',
    openingEn: "Queen's Gambit Declined · Tartakower Masterclass",
    taglineZh: '菲舍尔罕见以 1.c4/d4 开局，全盘用无懈可击的象控与 c/f 线协调彻底压垮斯帕斯基，赛后连对手也起身鼓掌。',
    taglineEn: 'Fischer’s positional symphony in the QGD—so pure that even Spassky stood up and applauded.',
    keyPlies: [27, 39, 51, 75, 81],
    pgn: `[Event "World Championship 1972"]
[Site "Reykjavik ISL"]
[Date "1972.07.23"]
[Round "6"]
[White "Fischer, Robert James"]
[Black "Spassky, Boris V"]
[Result "1-0"]
[WhiteElo "2785"]
[BlackElo "2660"]
[ECO "D59"]
[Opening "Queen's Gambit Declined: Tartakower Defense"]

1. c4 e6 2. Nf3 d5 3. d4 Nf6 4. Nc3 Be7 5. Bg5 O-O 6. e3 h6 7. Bh4 b6 8. cxd5 Nxd5 9. Bxe7 Qxe7 10. Nxd5 exd5 11. Rc1 Be6 12. Qa4 c5 13. Qa3 Rc8 14. Bb5 a6 15. dxc5 bxc5 16. O-O Ra7 17. Be2 Nd7 18. Nd4 Qf8 19. Nxe6 fxe6 20. e4 d4 21. f4 Qe7 22. e5 Rb8 23. Bc4 Kh8 24. Qh3 Nf8 25. b3 a5 26. f5 exf5 27. Rxf5 Nh7 28. Rcf1 Qd8 29. Qg3 Re7 30. h4 Rbb7 31. e6 Rbc7 32. Qe5 Qe8 33. a4 Qd8 34. R1f2 Qe8 35. R2f3 Qd8 36. Bd3 Qe8 37. Qe4 Nf6 38. Rxf6 gxf6 39. Rxf6 Kg8 40. Bc4 Kh8 41. Qf4 1-0`,
  },
  {
    id: 'curated_wei_yi_bruzon_2015',
    eventZh: '2015 儋州特级大师赛 · 韦奕二十一世纪不朽局',
    eventEn: '2015 Danzhou GM · Wei Yi Immortal',
    round: 'Round 2',
    date: '2015.07.03',
    white: 'Wei Yi',
    black: 'Lazaro Bruzon Batista',
    whiteElo: 2724,
    blackElo: 2669,
    result: '1-0',
    eco: 'B42',
    openingZh: '西西里防御 · 22.Rxf7!! 少年奇才弃车追杀',
    openingEn: 'Sicilian Defense · 22.Rxf7!! Brilliant King Hunt',
    taglineZh: '年仅 16 岁的韦奕弃车炸开 f7 防线，配以寂静妙手 27.Be4! 封锁所有退路，惊艳世界棋坛。',
    taglineEn: '16-year-old Wei Yi detonates f7 with 22.Rxf7!! and seals the king hunt with quiet moves like 27.Be4!.',
    keyPlies: [43, 47, 53, 63, 71],
    pgn: `[Event "6th Hainan Danzhou GM 2015"]
[Site "Danzhou CHN"]
[Date "2015.07.03"]
[Round "2"]
[White "Wei, Yi"]
[Black "Bruzon Batista, Lazaro"]
[Result "1-0"]
[WhiteElo "2724"]
[BlackElo "2669"]
[ECO "B42"]
[Opening "Sicilian Defense: Kan Variation"]

1. e4 c5 2. Nf3 e6 3. Nc3 a6 4. Be2 Nc6 5. d4 cxd4 6. Nxd4 Qc7 7. O-O Nf6 8. Be3 Be7 9. f4 d6 10. Kh1 O-O 11. Qe1 Nxd4 12. Bxd4 b5 13. Qg3 Bb7 14. a3 Rad8 15. Rae1 Rd7 16. Bd3 Qd8 17. Qh3 g6 18. f5 e5 19. Be3 Re8 20. fxg6 hxg6 21. Nd5 Nxd5 22. Rxf7 Kxf7 23. Qh7+ Ke6 24. exd5+ Kxd5 25. Be4+ Kxe4 26. Qf7 Bf6 27. Bd2+ Kd4 28. Be3+ Ke4 29. Qb3 Kf5 30. Rf1+ Kg4 31. Qd3 Bxg2+ 32. Kxg2 Qa8+ 33. Kg1 Bg5 34. Qe2+ Kh4 35. Bf2+ Kh3 36. Be1 1-0`,
  },
  {
    id: 'curated_byrne_fischer_1956',
    eventZh: '1956 纽约罗森沃尔德杯 · 世纪之局',
    eventEn: '1956 Rosenwald Memorial · Game of the Century',
    round: 'Round 8',
    date: '1956.10.17',
    white: 'Donald Byrne',
    black: 'Bobby Fischer',
    whiteElo: 2520,
    blackElo: 2400,
    result: '0-1',
    eco: 'D92',
    openingZh: '格林菲尔德防御 · 17...Be6!! 惊天弃后',
    openingEn: 'Grünfeld Defense · 17...Be6!! Queen Sacrifice',
    taglineZh: '13 岁菲舍尔走出 11...Na4! 与 17...Be6!! 惊天弃后，随后以经典「风车战术」席卷白方全军。',
    taglineEn: '13-year-old Fischer unleashes 17...Be6!! sacrificing his queen for a devastating windmill attack.',
    keyPlies: [22, 34, 36, 50, 82],
    pgn: `[Event "Third Rosenwald Trophy"]
[Site "New York USA"]
[Date "1956.10.17"]
[Round "8"]
[White "Byrne, Donald"]
[Black "Fischer, Robert James"]
[Result "0-1"]
[WhiteElo "2520"]
[BlackElo "2400"]
[ECO "D92"]
[Opening "Grünfeld Defense"]

1. Nf3 Nf6 2. c4 g6 3. Nc3 Bg7 4. d4 O-O 5. Bf4 d5 6. Qb3 dxc4 7. Qxc4 c6 8. e4 Nbd7 9. Rd1 Nb6 10. Qc5 Bg4 11. Bg5 Na4 12. Qa3 Nxc3 13. bxc3 Nxe4 14. Bxe7 Qb6 15. Bc4 Nxc3 16. Bc5 Rfe8+ 17. Kf1 Be6 18. Bxb6 Bxc4+ 19. Kg1 Ne2+ 20. Kf1 Nxd4+ 21. Kg1 Ne2+ 22. Kf1 Nc3+ 23. Kg1 axb6 24. Qb4 Ra4 25. Qxb6 Nxd1 26. h3 Rxa2 27. Kh2 Nxf2 28. Re1 Rxe1 29. Qd8+ Bf8 30. Nxe1 Bd5 31. Nf3 Ne4 32. Qb8 b5 33. h4 h5 34. Ne5 Kg7 35. Kg1 Bc5+ 36. Kf1 Ng3+ 37. Ke1 Bb4+ 38. Kd1 Bb3+ 39. Kc1 Ne2+ 40. Kb1 Nc3+ 41. Kc1 Rc2# 0-1`,
  },
  {
    id: 'curated_tal_larsen_1965_g10',
    eventZh: '1965 候选人半决赛 · 塔尔魔术弃马决胜局',
    eventEn: '1965 Candidates Semifinal · Tal vs Larsen G10',
    round: 'Game 10',
    date: '1965.08.08',
    white: 'Mikhail Tal',
    black: 'Bent Larsen',
    whiteElo: 2705,
    blackElo: 2660,
    result: '1-0',
    eco: 'B82',
    openingZh: '西西里舍维宁根 · 16.Nd5!! 里加魔术师弃子攻王',
    openingEn: 'Sicilian Scheveningen · 16.Nd5!! Tal Sacrifice',
    taglineZh: '决胜局中「里加魔术师」塔尔在第 16 步毅然弃马打开 e 线，以摧枯拉朽的直觉攻杀挺进决赛。',
    taglineEn: 'In the deciding 10th game, Mikhail Tal unleashes 16.Nd5!! to blow open the center against Larsen’s king.',
    keyPlies: [31, 41, 51, 61, 73],
    pgn: `[Event "Candidates Semifinal 1965"]
[Site "Bled YUG"]
[Date "1965.08.08"]
[Round "10"]
[White "Tal, Mikhail"]
[Black "Larsen, Bent"]
[Result "1-0"]
[WhiteElo "2705"]
[BlackElo "2660"]
[ECO "B82"]
[Opening "Sicilian Defense: Scheveningen Variation"]

1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 e6 5. Nc3 d6 6. Be3 Nf6 7. f4 Be7 8. Qf3 O-O 9. O-O-O Qc7 10. Ndb5 Qb8 11. g4 a6 12. Nd4 Nxd4 13. Bxd4 b5 14. g5 Nd7 15. Bd3 b4 16. Nd5 exd5 17. exd5 f5 18. Rde1 Rf7 19. h4 Bb7 20. Bxf5 Rxf5 21. Rxe7 Ne5 22. Qe4 Qf8 23. fxe5 Rf4 24. Qe3 Rf3 25. Qe2 Qxe7 26. Qxf3 dxe5 27. Re1 Qd6 28. Rxe5 Rd8 29. Qf4 Rf8 30. Qe4 b3 31. axb3 Rf1+ 32. Kd2 Qb4+ 33. c3 Qd6 34. Bc5 Qxc5 35. Re8+ Rf8 36. Qe6+ Kh8 37. Qf7 1-0`,
  },
];

function parseHeaderMap(headerBlock: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const regex = /\[([A-Za-z0-9_]+)\s+"([^"]*)"\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(headerBlock)) !== null) {
    headers[match[1]] = match[2];
  }
  return headers;
}

function parseElo(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 800 && n <= 3500 ? Math.trunc(n) : null;
}

/**
 * Strips nested PGN variations `(...)` while preserving brace comments `{...}` so
 * clocks/evals can still be extracted cleanly.
 */
function stripPgnVariations(movetext: string): string {
  let out = '';
  let parenDepth = 0;
  let inBrace = false;
  for (let i = 0; i < movetext.length; i++) {
    const ch = movetext[i];
    if (ch === '{' && parenDepth === 0) {
      inBrace = true;
      out += ch;
      continue;
    }
    if (ch === '}' && inBrace) {
      inBrace = false;
      out += ch;
      continue;
    }
    if (!inBrace) {
      if (ch === '(') {
        parenDepth += 1;
        continue;
      }
      if (ch === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
        continue;
      }
    }
    if (parenDepth === 0) {
      out += ch;
    }
  }
  return out;
}

/**
 * Parses a single PGN string into playable frames with FEN before/after, SAN, UCI,
 * and optional Lichess `[%clk]` / `[%eval]` annotations.
 */
export function parsePgnMoves(rawPgn: string): {
  headers: Record<string, string>;
  initialFen: string;
  moves: MasterGameMove[];
} {
  const normalized = rawPgn.replace(/\r\n/g, '\n').trim();
  const headerMatches = normalized.match(/^(\[[^\]]+\]\s*)+/);
  const headerBlock = headerMatches ? headerMatches[0] : '';
  const headers = parseHeaderMap(headerBlock);
  const movetextRaw = headerBlock ? normalized.slice(headerBlock.length).trim() : normalized;
  const movetext = stripPgnVariations(movetextRaw);

  const initialFen = headers.FEN && headers.SetUp === '1'
    ? headers.FEN
    : new Chess().fen();

  let chess: Chess;
  try {
    chess = new Chess(initialFen);
  } catch {
    chess = new Chess();
  }

  const moves: MasterGameMove[] = [];
  // Tokenize into SAN tokens and `{ ... }` comment blocks in order
  const tokenRegex = /\{([^}]*)\}|([^\s{}]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(movetext)) !== null) {
    if (match[1] !== undefined) {
      // Attach clock/eval/note to the most recently parsed move
      const last = moves[moves.length - 1];
      if (last) {
        const comment = match[1].trim();
        const clkMatch = comment.match(/\[%clk\s+([^\]]+)\]/);
        if (clkMatch) last.clock = clkMatch[1].trim();
        const evalMatch = comment.match(/\[%eval\s+([^\]]+)\]/);
        if (evalMatch) last.evalHint = evalMatch[1].trim();
        const cleanNote = comment.replace(/\[%[^\]]+\]/g, '').trim();
        if (cleanNote) last.annotation = cleanNote;
      }
      continue;
    }

    const token = match[2];
    if (!token) continue;
    if (/^\d+\.+$/.test(token)) continue;
    if (/^\$\d+$/.test(token)) continue;
    if (token === '1-0' || token === '0-1' || token === '1/2-1/2' || token === '*') break;

    const cleanSan = token.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
    if (!cleanSan) continue;

    const fenBefore = chess.fen();
    try {
      const moved = chess.move(cleanSan);
      if (!moved) break;
      const uci = `${moved.from}${moved.to}${moved.promotion || ''}`;
      moves.push({
        ply: moves.length + 1,
        san: moved.san,
        uci,
        fenBefore,
        fenAfter: chess.fen(),
      });
    } catch {
      // Stop gracefully on any unparseable trailing token without crashing
      break;
    }
  }

  return { headers, initialFen: headers.FEN && headers.SetUp === '1' ? initialFen : new Chess().fen(), moves };
}

/**
 * Splits a multi-game Lichess broadcast PGN blob into structured `MasterGameSummary` items.
 */
export function parseMultiGamePgn(
  rawPgn: string,
  opts: { roundId?: string; eventFallback?: string; roundFallback?: string } = {},
): MasterGameSummary[] {
  const text = rawPgn.replace(/\r\n/g, '\n').trim();
  if (!text) return [];

  // Split right before each `[Event "` header on a new line
  const chunks = text
    .split(/\n(?=\[Event\s+")/g)
    .map((c) => c.trim())
    .filter((c) => c.length > 10);

  const games: MasterGameSummary[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const pgn = chunks[i];
    const parsed = parsePgnMoves(pgn);
    // Skip empty/unstarted boards without any moves
    if (parsed.moves.length === 0) continue;

    const h = parsed.headers;
    const white = h.White || 'White';
    const black = h.Black || 'Black';
    const result = h.Result || '*';
    const idPrefix = opts.roundId ? `lichess_${opts.roundId}` : 'lichess_game';

    games.push({
      id: `${idPrefix}_b${i + 1}`,
      source: 'lichess_broadcast',
      event: h.Event || opts.eventFallback || 'Top GM Broadcast',
      round: h.Round || opts.roundFallback || `Board ${i + 1}`,
      date: h.UTCDate || h.Date || '',
      white,
      black,
      whiteElo: parseElo(h.WhiteElo),
      blackElo: parseElo(h.BlackElo),
      result,
      eco: h.ECO || '',
      opening: h.Opening || '',
      pgn,
      moveCount: parsed.moves.length,
      ongoing: result === '*',
    });
  }

  // Sort by highest average Elo so Super-GM top boards appear first
  games.sort((a, b) => {
    const avgA = ((a.whiteElo ?? 0) + (a.blackElo ?? 0)) / 2;
    const avgB = ((b.whiteElo ?? 0) + (b.blackElo ?? 0)) / 2;
    return avgB - avgA;
  });

  return games;
}

export function getCuratedMasterGameSummaries(): MasterGameSummary[] {
  return CURATED_MASTER_GAMES.map((g) => {
    const parsed = parsePgnMoves(g.pgn);
    return {
      id: g.id,
      source: 'curated',
      event: g.eventZh,
      eventEn: g.eventEn,
      round: g.round,
      date: g.date,
      white: g.white,
      black: g.black,
      whiteElo: g.whiteElo,
      blackElo: g.blackElo,
      result: g.result,
      eco: g.eco,
      opening: g.openingEn,
      openingZh: g.openingZh,
      taglineZh: g.taglineZh,
      taglineEn: g.taglineEn,
      pgn: g.pgn,
      moveCount: parsed.moves.length,
      ongoing: false,
      keyPlies: g.keyPlies,
    };
  });
}

function normalizeBroadcastTourEntry(raw: any): MasterBroadcastEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const tour = raw.tour && typeof raw.tour === 'object' ? raw.tour : raw;
  const id = String(tour.id ?? '').trim();
  const name = String(tour.name ?? '').trim();
  if (!id || !name) return null;

  const rawRounds: any[] = [];
  if (Array.isArray(raw.rounds)) {
    rawRounds.push(...raw.rounds);
  } else if (raw.round && typeof raw.round === 'object') {
    rawRounds.push(raw.round);
  }

  const rounds: MasterBroadcastRound[] = [];
  for (const r of rawRounds) {
    if (!r || typeof r !== 'object') continue;
    const rId = String(r.id ?? '').trim();
    const rName = String(r.name ?? '').trim();
    if (!rId || !isValidRoundId(rId)) continue;
    rounds.push({
      id: rId,
      name: rName || 'Round',
      slug: r.slug ? String(r.slug) : undefined,
      ongoing: Boolean(r.ongoing),
      finished: Boolean(r.finished),
      startsAt: typeof r.startsAt === 'number' && Number.isFinite(r.startsAt) ? r.startsAt : null,
      url: r.url ? String(r.url) : undefined,
    });
  }

  if (rounds.length === 0) return null;

  const activeRound =
    rounds.find((r) => r.ongoing) ||
    rounds[rounds.length - 1] ||
    rounds[0];

  return {
    id,
    name,
    slug: tour.slug ? String(tour.slug) : undefined,
    tier: Number(tour.tier ?? 3) || 3,
    description: typeof tour.description === 'string' ? tour.description.slice(0, 180) : undefined,
    url: tour.url ? String(tour.url) : undefined,
    ongoing: rounds.some((r) => r.ongoing),
    activeRoundId: activeRound.id,
    rounds: rounds.slice(-8),
  };
}

/**
 * Fetches active & recent top GM tournaments from Lichess Public Broadcasts API.
 */
export async function fetchLichessTopBroadcasts(
  fetchImpl: BroadcastFetchLike,
  limit = 10,
): Promise<MasterBroadcastEvent[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetchImpl(`${LICHESS_API_BASE}/api/broadcast/top?page=1`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': LICHESS_USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Lichess broadcast HTTP ${res.status}`);
    }
    const text = await res.text();
    const payload = JSON.parse(text) as {
      active?: unknown[];
      past?: { currentPageResults?: unknown[] };
      upcoming?: unknown[];
    };

    const collected: MasterBroadcastEvent[] = [];
    const seen = new Set<string>();

    const pushList = (arr: unknown[] | undefined) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        const normalized = normalizeBroadcastTourEntry(item);
        if (!normalized || seen.has(normalized.id)) continue;
        seen.add(normalized.id);
        collected.push(normalized);
        if (collected.length >= limit) break;
      }
    };

    pushList(payload.active);
    if (collected.length < limit) {
      pushList(payload.past?.currentPageResults);
    }

    return collected;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches & parses all played boards from one Lichess broadcast round PGN.
 */
export async function fetchLichessBroadcastRound(
  fetchImpl: BroadcastFetchLike,
  roundId: string,
  meta: { eventFallback?: string; roundFallback?: string } = {},
): Promise<MasterGameSummary[]> {
  const cleanId = roundId.trim();
  if (!isValidRoundId(cleanId)) {
    throw new Error('INVALID_ROUND_ID');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetchImpl(
      `${LICHESS_API_BASE}/api/broadcast/round/${encodeURIComponent(cleanId)}.pgn`,
      {
        headers: {
          Accept: 'application/x-chess-pgn, text/plain',
          'User-Agent': LICHESS_USER_AGENT,
        },
        signal: controller.signal,
      },
    );
    if (!res.ok) {
      throw new Error(`Lichess round PGN HTTP ${res.status}`);
    }
    const rawPgn = await res.text();
    return parseMultiGamePgn(rawPgn, {
      roundId: cleanId,
      eventFallback: meta.eventFallback,
      roundFallback: meta.roundFallback,
    });
  } finally {
    clearTimeout(timer);
  }
}
