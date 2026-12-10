import type { RoadTheme } from './types';

interface ThemePalette {
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogDensity: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  cloudColor: number;
  sunDiscColor: number;
  sunPos: [number, number, number];
  isNight: boolean;
}

export const THEME_PALETTES: Record<RoadTheme, ThemePalette> = {
  day: {
    skyTop: 0x3b82f6,
    skyHorizon: 0xbae6fd,
    fogColor: 0xb8dff8,
    fogDensity: 0.0036,
    sunColor: 0xfff8e7,
    sunIntensity: 1.2,
    hemiSky: 0xdbeafe,
    hemiGround: 0x3f6212,
    hemiIntensity: 0.78,
    cloudColor: 0xffffff,
    sunDiscColor: 0xfef08a,
    sunPos: [80, 95, -180],
    isNight: false,
  },
  golden: {
    skyTop: 0x312e81,
    skyHorizon: 0xfb923c,
    fogColor: 0xe89b6c,
    fogDensity: 0.0042,
    sunColor: 0xffb366,
    sunIntensity: 1.35,
    hemiSky: 0xfed7aa,
    hemiGround: 0x451a03,
    hemiIntensity: 0.68,
    cloudColor: 0xffd7b5,
    sunDiscColor: 0xfde047,
    sunPos: [30, 26, -210],
    isNight: false,
  },
  mist: {
    skyTop: 0x475569,
    skyHorizon: 0xcbd5e1,
    fogColor: 0x94a3b8,
    fogDensity: 0.0074,
    sunColor: 0xe2e8f0,
    sunIntensity: 0.75,
    hemiSky: 0xe2e8f0,
    hemiGround: 0x334155,
    hemiIntensity: 0.85,
    cloudColor: 0xdbe4ee,
    sunDiscColor: 0xf1f5f9,
    sunPos: [-60, 70, -180],
    isNight: false,
  },
  night: {
    skyTop: 0x050816,
    skyHorizon: 0x172554,
    fogColor: 0x0b1224,
    fogDensity: 0.0054,
    sunColor: 0x93c5fd,
    sunIntensity: 0.55,
    hemiSky: 0x1e3a8a,
    hemiGround: 0x090d16,
    hemiIntensity: 0.55,
    cloudColor: 0x1e293b,
    sunDiscColor: 0xe0f2fe,
    sunPos: [-50, 75, -190],
    isNight: true,
  },
};
