// Four High-Contrast Tactile Chess Piece & Sanctum Atmosphere Themes

export interface PieceMaterialSpec {
  color: number;
  roughness: number;
  metalness: number;
  emissive: number;
  emissiveIntensity: number;
}

export interface BoardMaterialSpec {
  lightSquare: number;
  lightRoughness: number;
  lightMetalness: number;
  darkSquare: number;
  darkRoughness: number;
  darkMetalness: number;
}

export interface MagicPaletteSpec {
  primary: number;
  secondary: number;
  capture: number;
  check: number;
}

export interface EyeGlowSpec {
  whiteColor: number;
  whiteEmissive: number;
  blackColor: number;
  blackEmissive: number;
  intensity: number;
}

export interface AtmosphereThemeSpec {
  fogColor: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyLight: number;
  keyIntensity: number;
  rimLight: number;
  southFill: number;
  brazierLight: number;
  brazierCore: number;
  brazierHalo: number;
  northWin: number;
  southWin: number;
  faceLightSouth: number;
  faceLightNorth: number;
  altarStone: number;
  opponentRobe: number;
  opponentArmor: number;
  opponentGlow: number;
}

export type SurfaceKind =
  | 'marble'
  | 'wood'
  | 'sanctum'
  | 'qin'
  | 'three_kingdoms'
  | 'arcane'
  | 'stone';

export interface PieceThemeConfig {
  id: string;
  name: string;
  englishName: string;
  subtitle: string;
  surfaceKind?: SurfaceKind;
  swatchWhite: string;
  swatchBlack: string;
  swatchAccent: string;
  whitePiece: PieceMaterialSpec;
  blackPiece: PieceMaterialSpec;
  goldTrim: PieceMaterialSpec;
  forgedSteel: PieceMaterialSpec;
  eyeGlow: EyeGlowSpec;
  board: BoardMaterialSpec;
  magic: MagicPaletteSpec;
  atmosphere: AtmosphereThemeSpec;
}

export const PIECE_THEMES: PieceThemeConfig[] = [
  {
    id: 'classic_marble',
    name: '经典大理石',
    englishName: 'Classic Marble',
    subtitle: '卡拉拉白玉 · 墨玉金脉',
    surfaceKind: 'marble',
    swatchWhite: '#f0e9dc',
    swatchBlack: '#2b313e',
    swatchAccent: '#d6b262',
    whitePiece: {
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.03,
      emissive: 0x0c0a08,
      emissiveIntensity: 0.03,
    },
    blackPiece: {
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.08,
      emissive: 0x101420,
      emissiveIntensity: 0.14,
    },
    goldTrim: {
      color: 0xdab258,
      roughness: 0.22,
      metalness: 0.90,
      emissive: 0x261a05,
      emissiveIntensity: 0.16,
    },
    forgedSteel: {
      color: 0xc8d2de,
      roughness: 0.24,
      metalness: 0.86,
      emissive: 0x0a0d14,
      emissiveIntensity: 0.06,
    },
    eyeGlow: {
      whiteColor: 0xfff5d6,
      whiteEmissive: 0xffd268,
      blackColor: 0xffb366,
      blackEmissive: 0xff6e24,
      intensity: 1.35,
    },
    board: {
      lightSquare: 0xffffff,
      lightRoughness: 0.36,
      lightMetalness: 0.03,
      darkSquare: 0xffffff,
      darkRoughness: 0.30,
      darkMetalness: 0.08,
    },
    magic: {
      primary: 0xf0cc6a,
      secondary: 0x8fb8ff,
      capture: 0xff7a3d,
      check: 0xe63946,
    },
    atmosphere: {
      fogColor: 0x181f2c,
      hemiSky: 0xedf2fa,
      hemiGround: 0x4a4339,
      hemiIntensity: 0.68,
      keyLight: 0xfff4e2,
      keyIntensity: 2.25,
      rimLight: 0xdceaff,
      southFill: 0xffe8c8,
      brazierLight: 0xffa452,
      brazierCore: 0xffc882,
      brazierHalo: 0xff9840,
      northWin: 0xb8d4ff,
      southWin: 0xffcf8a,
      faceLightSouth: 0xfff2dc,
      faceLightNorth: 0xe2eeff,
      altarStone: 0x343b4a,
      opponentRobe: 0x1f2534,
      opponentArmor: 0x4d5870,
      opponentGlow: 0xe8be5a,
    },
  },
  {
    id: 'classic_wood',
    name: '经典实木',
    englishName: 'Classic Wood',
    subtitle: '黄杨暖木 · 玫瑰胡桃',
    surfaceKind: 'wood',
    swatchWhite: '#e6c894',
    swatchBlack: '#663820',
    swatchAccent: '#c9973e',
    whitePiece: {
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.02,
      emissive: 0x120b04,
      emissiveIntensity: 0.03,
    },
    blackPiece: {
      color: 0xffffff,
      roughness: 0.36,
      metalness: 0.04,
      emissive: 0x180b05,
      emissiveIntensity: 0.12,
    },
    goldTrim: {
      color: 0xd4a448,
      roughness: 0.25,
      metalness: 0.86,
      emissive: 0x241704,
      emissiveIntensity: 0.14,
    },
    forgedSteel: {
      color: 0xc0b6a6,
      roughness: 0.32,
      metalness: 0.78,
      emissive: 0x0c0905,
      emissiveIntensity: 0.04,
    },
    eyeGlow: {
      whiteColor: 0xffeec2,
      whiteEmissive: 0xf4bd4c,
      blackColor: 0xffa654,
      blackEmissive: 0xe86420,
      intensity: 1.25,
    },
    board: {
      lightSquare: 0xffffff,
      lightRoughness: 0.46,
      lightMetalness: 0.02,
      darkSquare: 0xffffff,
      darkRoughness: 0.40,
      darkMetalness: 0.04,
    },
    magic: {
      primary: 0xedc05c,
      secondary: 0x8cc2a0,
      capture: 0xeb6a2c,
      check: 0xd93838,
    },
    atmosphere: {
      fogColor: 0x1d1610,
      hemiSky: 0xf7ead6,
      hemiGround: 0x523b28,
      hemiIntensity: 0.72,
      keyLight: 0xffedd2,
      keyIntensity: 2.32,
      rimLight: 0xffe0b8,
      southFill: 0xffdfb8,
      brazierLight: 0xff983c,
      brazierCore: 0xffc070,
      brazierHalo: 0xf28224,
      northWin: 0xcad9f0,
      southWin: 0xffc478,
      faceLightSouth: 0xffeece,
      faceLightNorth: 0xf2e4d0,
      altarStone: 0x3b2d22,
      opponentRobe: 0x2e1e15,
      opponentArmor: 0x624a38,
      opponentGlow: 0xebb448,
    },
  },
  {
    id: 'sanctum',
    name: '圣殿黑曜石',
    englishName: 'Sanctum Obsidian',
    subtitle: '象牙石雕 · 暗金黑曜',
    surfaceKind: 'sanctum',
    swatchWhite: '#ebe3d3',
    swatchBlack: '#242934',
    swatchAccent: '#d9b155',
    whitePiece: {
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.06,
      emissive: 0x120f08,
      emissiveIntensity: 0.06,
    },
    blackPiece: {
      color: 0xffffff,
      roughness: 0.30,
      metalness: 0.18,
      emissive: 0x0b0e16,
      emissiveIntensity: 0.12,
    },
    goldTrim: {
      color: 0xd9b155,
      roughness: 0.25,
      metalness: 0.88,
      emissive: 0x241805,
      emissiveIntensity: 0.15,
    },
    forgedSteel: {
      color: 0xaab4c2,
      roughness: 0.32,
      metalness: 0.84,
      emissive: 0x000000,
      emissiveIntensity: 0.0,
    },
    eyeGlow: {
      whiteColor: 0xfff3c8,
      whiteEmissive: 0xffd066,
      blackColor: 0xffa042,
      blackEmissive: 0xff5a18,
      intensity: 1.5,
    },
    board: {
      lightSquare: 0xd8cfc0,
      lightRoughness: 0.38,
      lightMetalness: 0.05,
      darkSquare: 0x262c38,
      darkRoughness: 0.28,
      darkMetalness: 0.16,
    },
    magic: {
      primary: 0xf5d76e,
      secondary: 0x8fb8ff,
      capture: 0xff7033,
      check: 0xe63946,
    },
    atmosphere: {
      fogColor: 0x0b0f19,
      hemiSky: 0xd8ccb8,
      hemiGround: 0x2a2118,
      hemiIntensity: 0.66,
      keyLight: 0xfff0d6,
      keyIntensity: 2.45,
      rimLight: 0xd8cbb8,
      southFill: 0xffe4c0,
      brazierLight: 0xff8e32,
      brazierCore: 0xffb866,
      brazierHalo: 0xff8524,
      northWin: 0x9bc4ff,
      southWin: 0xffb85c,
      faceLightSouth: 0xffefd6,
      faceLightNorth: 0xdde8ff,
      altarStone: 0x262933,
      opponentRobe: 0x1a1e2a,
      opponentArmor: 0x3b4252,
      opponentGlow: 0xffb844,
    },
  },
  {
    id: 'qin',
    name: '秦汉青铜',
    englishName: 'Qin Bronze',
    subtitle: '古铜回纹 · 玄铁朱漆',
    surfaceKind: 'qin',
    swatchWhite: '#86bba5',
    swatchBlack: '#4d2320',
    swatchAccent: '#cf874c',
    whitePiece: {
      color: 0xffffff,
      roughness: 0.38,
      metalness: 0.34,
      emissive: 0x0b241b,
      emissiveIntensity: 0.14,
    },
    blackPiece: {
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.42,
      emissive: 0x240b08,
      emissiveIntensity: 0.18,
    },
    goldTrim: {
      color: 0xd48b4b,
      roughness: 0.28,
      metalness: 0.86,
      emissive: 0x2e1605,
      emissiveIntensity: 0.18,
    },
    forgedSteel: {
      color: 0x89b39d,
      roughness: 0.36,
      metalness: 0.76,
      emissive: 0x0b1d15,
      emissiveIntensity: 0.08,
    },
    eyeGlow: {
      whiteColor: 0xbaf5dc,
      whiteEmissive: 0x5ad4a2,
      blackColor: 0xf08c54,
      blackEmissive: 0xd94c24,
      intensity: 1.75,
    },
    board: {
      lightSquare: 0xc2d1c2,
      lightRoughness: 0.44,
      lightMetalness: 0.10,
      darkSquare: 0x2d201e,
      darkRoughness: 0.34,
      darkMetalness: 0.22,
    },
    magic: {
      primary: 0x62cf9f,
      secondary: 0xd98f52,
      capture: 0xe65830,
      check: 0xd43030,
    },
    atmosphere: {
      fogColor: 0x0b1512,
      hemiSky: 0xa6cfbd,
      hemiGround: 0x382016,
      hemiIntensity: 0.70,
      keyLight: 0xffe6c6,
      keyIntensity: 2.48,
      rimLight: 0x8ac9af,
      southFill: 0xf2be8b,
      brazierLight: 0xf27638,
      brazierCore: 0xffa65c,
      brazierHalo: 0xd95d24,
      northWin: 0x76c2a2,
      southWin: 0xf0a05e,
      faceLightSouth: 0xffddb2,
      faceLightNorth: 0xb0e2cc,
      altarStone: 0x252c28,
      opponentRobe: 0x2b1715,
      opponentArmor: 0x4f5e52,
      opponentGlow: 0x62d6a4,
    },
  },
  {
    id: 'three_kingdoms',
    name: '赤壁金戈',
    englishName: 'Red Cliffs',
    subtitle: '古铜鎏金 · 沧铁云纹',
    surfaceKind: 'three_kingdoms',
    swatchWhite: '#d6be92',
    swatchBlack: '#304361',
    swatchAccent: '#c46c49',
    whitePiece: {
      color: 0xffffff,
      roughness: 0.36,
      metalness: 0.30,
      emissive: 0x221406,
      emissiveIntensity: 0.10,
    },
    blackPiece: {
      color: 0xffffff,
      roughness: 0.30,
      metalness: 0.44,
      emissive: 0x0c1626,
      emissiveIntensity: 0.16,
    },
    goldTrim: {
      color: 0xc9784e,
      roughness: 0.26,
      metalness: 0.82,
      emissive: 0x331408,
      emissiveIntensity: 0.18,
    },
    forgedSteel: {
      color: 0xa4b9d1,
      roughness: 0.28,
      metalness: 0.84,
      emissive: 0x0d1624,
      emissiveIntensity: 0.08,
    },
    eyeGlow: {
      whiteColor: 0xf5dfb0,
      whiteEmissive: 0xd67c3c,
      blackColor: 0xa6cde8,
      blackEmissive: 0x4d8bc4,
      intensity: 1.55,
    },
    board: {
      lightSquare: 0xd8cab2,
      lightRoughness: 0.40,
      lightMetalness: 0.06,
      darkSquare: 0x273347,
      darkRoughness: 0.30,
      darkMetalness: 0.20,
    },
    magic: {
      primary: 0xd98448,
      secondary: 0x6c9cc9,
      capture: 0xd44b38,
      check: 0xd43748,
    },
    atmosphere: {
      fogColor: 0x141118,
      hemiSky: 0xaec2de,
      hemiGround: 0x3d241b,
      hemiIntensity: 0.68,
      keyLight: 0xf7dfc2,
      keyIntensity: 2.42,
      rimLight: 0x89afd6,
      southFill: 0xe6a882,
      brazierLight: 0xde6c3a,
      brazierCore: 0xf29c64,
      brazierHalo: 0xc44c2c,
      northWin: 0x7da4cc,
      southWin: 0xe38f5b,
      faceLightSouth: 0xf2d2b0,
      faceLightNorth: 0xa8c4e0,
      altarStone: 0x232938,
      opponentRobe: 0x1c2840,
      opponentArmor: 0x455470,
      opponentGlow: 0xd4784a,
    },
  },
  {
    id: 'arcane',
    name: '奥术星穹',
    englishName: 'Arcane Astral',
    subtitle: '月银星轨 · 暮紫秘晶',
    surfaceKind: 'arcane',
    swatchWhite: '#b8ccd9',
    swatchBlack: '#3e3354',
    swatchAccent: '#8bb8c7',
    whitePiece: {
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.38,
      emissive: 0x172b38,
      emissiveIntensity: 0.16,
    },
    blackPiece: {
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.36,
      emissive: 0x1b142c,
      emissiveIntensity: 0.22,
    },
    goldTrim: {
      color: 0x90bcc9,
      roughness: 0.22,
      metalness: 0.84,
      emissive: 0x193845,
      emissiveIntensity: 0.20,
    },
    forgedSteel: {
      color: 0xc7d8e6,
      roughness: 0.24,
      metalness: 0.86,
      emissive: 0x132438,
      emissiveIntensity: 0.12,
    },
    eyeGlow: {
      whiteColor: 0xd8eef5,
      whiteEmissive: 0x76b8cc,
      blackColor: 0xd2c0e6,
      blackEmissive: 0x8d6bb8,
      intensity: 1.65,
    },
    board: {
      lightSquare: 0xbac7d6,
      lightRoughness: 0.32,
      lightMetalness: 0.14,
      darkSquare: 0x26233a,
      darkRoughness: 0.26,
      darkMetalness: 0.24,
    },
    magic: {
      primary: 0x82bccc,
      secondary: 0x9c82ba,
      capture: 0xc96c9a,
      check: 0xd44b72,
    },
    atmosphere: {
      fogColor: 0x111221,
      hemiSky: 0xa7bfd4,
      hemiGround: 0x2c223b,
      hemiIntensity: 0.70,
      keyLight: 0xdce7f2,
      keyIntensity: 2.38,
      rimLight: 0xa592c4,
      southFill: 0x9bc0d6,
      brazierLight: 0x6e9bc4,
      brazierCore: 0x9cc7db,
      brazierHalo: 0x7e6cb3,
      northWin: 0x9784bd,
      southWin: 0x7db3cc,
      faceLightSouth: 0xb8d4e3,
      faceLightNorth: 0xc2b5db,
      altarStone: 0x222036,
      opponentRobe: 0x26203d,
      opponentArmor: 0x484569,
      opponentGlow: 0x82b8c9,
    },
  },
];

export function getPieceThemeById(id: string | null | undefined): PieceThemeConfig {
  return PIECE_THEMES.find((t) => t.id === id) || PIECE_THEMES[0];
}
