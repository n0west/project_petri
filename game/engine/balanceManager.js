/**
 * balanceManager.js — バランス定数の一元管理
 * balanceConfig.jsonから読み込んだ値をエンジン各所に提供する
 * engine/内のモジュールがDOMに依存せず定数を参照できるようにする
 */

/** デフォルト値（JSONが読めなかった場合のフォールバック） */
const DEFAULTS = {
  growth: { divisor: 4380000, maxOfflineSeconds: 86400 },
  capacity: { base: 1000 },
  environment: { matchBonus: 1.2, bonusPerLevel: 0.05, mismatchBase: 0.6, adaptabilityScale: 1000 },
  economy: {
    basePrices: { common: 10, uncommon: 30, rare: 100, legendary: 500 },
    productivityDivisor: 50,
    minStockReserve: 10,
  },
  harvest: { amounts: [5, 10, 30, 120, 600, 3600], autoIntervalTicks: 60 },
  upgrades: {},
  quest: {
    maxActive: 2,
    durationMs: 1800000,
    requiredAmounts: { common: { min: 50, max: 200 }, uncommon: { min: 30, max: 100 }, rare: { min: 10, max: 50 } },
    rewardPerUnit: { common: 0.1, uncommon: 0.3, rare: 1.0 },
  },
};

let _config = { ...DEFAULTS };

/**
 * balanceConfigを設定する（ui.jsがJSON読み込み後に呼び出す）
 * @param {object} config - balanceConfig.jsonの内容
 */
export function setBalanceConfig(config) {
  _config = config;
}

/**
 * 現在のbalanceConfigを取得する
 * @returns {object}
 */
export function getBalanceConfig() {
  return _config;
}

// === 便利アクセサ（よく使う値への直接アクセス） ===

export function getGrowthDivisor() {
  return _config.growth?.divisor ?? DEFAULTS.growth.divisor;
}

export function getMaxOfflineSeconds() {
  return _config.growth?.maxOfflineSeconds ?? DEFAULTS.growth.maxOfflineSeconds;
}

export function getBaseCapacity() {
  return _config.capacity?.base ?? DEFAULTS.capacity.base;
}

export function getEnvMatchBonus() {
  return _config.environment?.matchBonus ?? DEFAULTS.environment.matchBonus;
}

export function getEnvBonusPerLevel() {
  return _config.environment?.bonusPerLevel ?? DEFAULTS.environment.bonusPerLevel;
}

export function getEnvMismatchBase() {
  return _config.environment?.mismatchBase ?? DEFAULTS.environment.mismatchBase;
}

export function getAdaptabilityScale() {
  return _config.environment?.adaptabilityScale ?? DEFAULTS.environment.adaptabilityScale;
}

export function getEconomyBasePrices() {
  return _config.economy?.basePrices ?? DEFAULTS.economy.basePrices;
}

export function getProductivityDivisor() {
  return _config.economy?.productivityDivisor ?? DEFAULTS.economy.productivityDivisor;
}

export function getMinStockReserve() {
  return _config.economy?.minStockReserve ?? DEFAULTS.economy.minStockReserve;
}

export function getHarvestAmounts() {
  return _config.harvest?.amounts ?? DEFAULTS.harvest.amounts;
}

export function getAutoIntervalTicks() {
  return _config.harvest?.autoIntervalTicks ?? DEFAULTS.harvest.autoIntervalTicks;
}

export function getQuestConfig() {
  return _config.quest ?? DEFAULTS.quest;
}
