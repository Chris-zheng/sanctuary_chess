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

export interface PieceThemeConfig {
  id: string;
  name: string;
  englishName: string;
  subtitle: string;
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
    id: 'sanctum',
    name: '圣殿大理石',
    englishName: 'Sanctum Marble',
    subtitle: '象牙石雕 · 黑曜石金',
    swatchWhite: '#efe7d6',
    swatchBlack: '#1c202a',
    swatchAccent: '#dfb44c',
    whitePiece: {
      color: 0xefe7d6,
      roughness: 0.44,
      metalness: 0.06,
      emissive: 0x16120a,
      emissiveIntensity: 0.08,
    },
    blackPiece: {
      color: 0x1b1f29,
      roughness: 0.34,
      metalness: 0.24,
      emissive: 0x05070c,
      emissiveIntensity: 0.06,
    },
    goldTrim: {
      color: 0xdfb44c,
      roughness: 0.26,
      metalness: 0.88,
      emissive: 0x261804,
      emissiveIntensity: 0.16,
    },
    forgedSteel: {
      color: 0xaab4c2,
      roughness: 0.34,
      metalness: 0.84,
      emissive: 0x000000,
      emissiveIntensity: 0.0,
    },
    eyeGlow: {
      whiteColor: 0xfff3c8,
      whiteEmissive: 0xffd066,
      blackColor: 0xffa042,
      blackEmissive: 0xff5a18,
      intensity: 1.55,
    },
    board: {
      lightSquare: 0xe3dac8,
      lightRoughness: 0.36,
      lightMetalness: 0.06,
      darkSquare: 0x141720,
      darkRoughness: 0.26,
      darkMetalness: 0.2,
    },
    magic: {
      primary: 0xf5d76e,
      secondary: 0x8fb8ff,
      capture: 0xff7033,
      check: 0xe63946,
    },
    atmosphere: {
      fogColor: 0x080b14,
      hemiSky: 0xd8ccb8,
      hemiGround: 0x261d14,
      hemiIntensity: 0.62,
      keyLight: 0xfff0d6,
      keyIntensity: 2.55,
      rimLight: 0xd8cbb8,
      southFill: 0xffe4c0,
      brazierLight: 0xff8e32,
      brazierCore: 0xffb866,
      brazierHalo: 0xff8524,
      northWin: 0x9bc4ff,
      southWin: 0xffb85c,
      faceLightSouth: 0xffefd6,
      faceLightNorth: 0xdde8ff,
      altarStone: 0x23252d,
      opponentRobe: 0x1a1e2a,
      opponentArmor: 0x3b4252,
      opponentGlow: 0xffb844,
    },
  },
  {
    id: 'qin',
    name: '秦汉青铜',
    englishName: 'Qin Bronze',
    subtitle: '青翠铜绿 · 朱漆玄铁',
    swatchWhite: '#6ec9a4',
    swatchBlack: '#4a1513',
    swatchAccent: '#de823c',
    whitePiece: {
      color: 0x72cfa9,
      roughness: 0.38,
      metalness: 0.48,
      emissive: 0x0c3425,
      emissiveIntensity: 0.22,
    },
    blackPiece: {
      color: 0x471513,
      roughness: 0.3,
      metalness: 0.56,
      emissive: 0x360805,
      emissiveIntensity: 0.24,
    },
    goldTrim: {
      color: 0xe0863e,
      roughness: 0.28,
      metalness: 0.9,
      emissive: 0x3a1804,
      emissiveIntensity: 0.24,
    },
    forgedSteel: {
      color: 0x7cb89a,
      roughness: 0.36,
      metalness: 0.78,
      emissive: 0x0b2218,
      emissiveIntensity: 0.12,
    },
    eyeGlow: {
      whiteColor: 0x9effd6,
      whiteEmissive: 0x2ef0a0,
      blackColor: 0xff7e3a,
      blackEmissive: 0xff3b12,
      intensity: 2.05,
    },
    board: {
      lightSquare: 0xc2d9c2,
      lightRoughness: 0.44,
      lightMetalness: 0.14,
      darkSquare: 0x231715,
      darkRoughness: 0.34,
      darkMetalness: 0.26,
    },
    magic: {
      primary: 0x52e0a5,
      secondary: 0xe88e42,
      capture: 0xff4e22,
      check: 0xd92626,
    },
    atmosphere: {
      fogColor: 0x091410,
      hemiSky: 0x9fd8be,
      hemiGround: 0x381d12,
      hemiIntensity: 0.68,
      keyLight: 0xffe4be,
      keyIntensity: 2.6,
      rimLight: 0x78d4ae,
      southFill: 0xffb978,
      brazierLight: 0xff6b22,
      brazierCore: 0xff9a44,
      brazierHalo: 0xe85214,
      northWin: 0x62d4a6,
      southWin: 0xff9848,
      faceLightSouth: 0xffd9a8,
      faceLightNorth: 0xa4f0cc,
      altarStone: 0x222924,
      opponentRobe: 0x281412,
      opponentArmor: 0x4b5c4d,
      opponentGlow: 0x48eba8,
    },
  },
  {
    id: 'three_kingdoms',
    name: '赤壁金戈',
    englishName: 'Red Cliffs',
    subtitle: '赤焰金漆 · 沧澜玄钢',
    swatchWhite: '#f0b856',
    swatchBlack: '#16356b',
    swatchAccent: '#ef4426',
    whitePiece: {
      color: 0xf0bc60,
      roughness: 0.34,
      metalness: 0.42,
      emissive: 0x421c04,
      emissiveIntensity: 0.22,
    },
    blackPiece: {
      color: 0x183870,
      roughness: 0.28,
      metalness: 0.62,
      emissive: 0x0a1c44,
      emissiveIntensity: 0.28,
    },
    goldTrim: {
      color: 0xf25228,
      roughness: 0.24,
      metalness: 0.82,
      emissive: 0x5c1406,
      emissiveIntensity: 0.34,
    },
    forgedSteel: {
      color: 0x9ac0ea,
      roughness: 0.26,
      metalness: 0.9,
      emissive: 0x0c1b36,
      emissiveIntensity: 0.14,
    },
    eyeGlow: {
      whiteColor: 0xffe296,
      whiteEmissive: 0xff6e1a,
      blackColor: 0x8fd4ff,
      blackEmissive: 0x2996ff,
      intensity: 2.1,
    },
    board: {
      lightSquare: 0xe6c894,
      lightRoughness: 0.38,
      lightMetalness: 0.08,
      darkSquare: 0x132240,
      darkRoughness: 0.26,
      darkMetalness: 0.28,
    },
    magic: {
      primary: 0xff7028,
      secondary: 0x4da8ff,
      capture: 0xff2e1f,
      check: 0xff1e38,
    },
    atmosphere: {
      fogColor: 0x130b14,
      hemiSky: 0x9ac2ff,
      hemiGround: 0x421b10,
      hemiIntensity: 0.66,
      keyLight: 0xffd5a6,
      keyIntensity: 2.65,
      rimLight: 0x5ea6ff,
      southFill: 0xff8a4c,
      brazierLight: 0xff4a18,
      brazierCore: 0xff7a36,
      brazierHalo: 0xe62c12,
      northWin: 0x4f9eff,
      southWin: 0xff6e30,
      faceLightSouth: 0xffc694,
      faceLightNorth: 0x8cc6ff,
      altarStone: 0x1d2336,
      opponentRobe: 0x122244,
      opponentArmor: 0x3b4d74,
      opponentGlow: 0xff5a28,
    },
  },
  {
    id: 'arcane',
    name: '奥术星穹',
    englishName: 'Arcane Astral',
    subtitle: '秘银冰晶 · 虚空紫晶',
    swatchWhite: '#8ce6ff',
    swatchBlack: '#521b91',
    swatchAccent: '#5cf2ff',
    whitePiece: {
      color: 0x96e8ff,
      roughness: 0.2,
      metalness: 0.62,
      emissive: 0x166488,
      emissiveIntensity: 0.42,
    },
    blackPiece: {
      color: 0x4d1888,
      roughness: 0.22,
      metalness: 0.56,
      emissive: 0x4a128c,
      emissiveIntensity: 0.52,
    },
    goldTrim: {
      color: 0x62f4ff,
      roughness: 0.16,
      metalness: 0.9,
      emissive: 0x1888a8,
      emissiveIntensity: 0.5,
    },
    forgedSteel: {
      color: 0xd0eaff,
      roughness: 0.2,
      metalness: 0.92,
      emissive: 0x163864,
      emissiveIntensity: 0.26,
    },
    eyeGlow: {
      whiteColor: 0xc2fbff,
      whiteEmissive: 0x2ae8ff,
      blackColor: 0xe6a8ff,
      blackEmissive: 0xc238ff,
      intensity: 2.6,
    },
    board: {
      lightSquare: 0xa4c4ea,
      lightRoughness: 0.24,
      lightMetalness: 0.24,
      darkSquare: 0x160d34,
      darkRoughness: 0.2,
      darkMetalness: 0.36,
    },
    magic: {
      primary: 0x52f2ff,
      secondary: 0xc66cff,
      capture: 0xff3ee0,
      check: 0xff2e88,
    },
    atmosphere: {
      fogColor: 0x090822,
      hemiSky: 0x86c8ff,
      hemiGround: 0x30124d,
      hemiIntensity: 0.72,
      keyLight: 0xd4ecff,
      keyIntensity: 2.55,
      rimLight: 0xb672ff,
      southFill: 0x7cd8ff,
      brazierLight: 0x4da8ff,
      brazierCore: 0x7ef2ff,
      brazierHalo: 0x8e4cff,
      northWin: 0xa864ff,
      southWin: 0x52d4ff,
      faceLightSouth: 0x9ce8ff,
      faceLightNorth: 0xcfa4ff,
      altarStone: 0x1b1538,
      opponentRobe: 0x26124a,
      opponentArmor: 0x453b7a,
      opponentGlow: 0x54f0ff,
    },
  },
];

export function getPieceThemeById(id: string | null | undefined): PieceThemeConfig {
  return PIECE_THEMES.find((t) => t.id === id) || PIECE_THEMES[0];
}
