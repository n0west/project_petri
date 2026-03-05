/**
 * gameState.js — ゲーム全体の状態管理
 * DOMに一切依存しない純粋なデータ層
 */

import { getBaseCapacity, getEnvMatchBonus, getEnvBonusPerLevel } from "./balanceManager.js";

/** 初期状態を生成する */
export function createInitialState() {
  const now = Date.now();
  return {
    player: {
      money: 0,
      labLevel: 1,
      contributionPoints: 0,
      exp: 0,
    },

    petriDishes: [
      createPetriDish(1, now),
    ],

    stock: { "kin_001": 50 },

    upgrades: {
      petriDishSlots: 1,
      petriDishCapacity: 1,
      microscope: 1,
      environmentControl: 1,
      harvestAmount: 1,
      autoHarvest: 0,
      mediumQuality: 1,
    },

    unlockedDishTypes: ["dish_normal"],

    autoHarvestEnabled: true,

    activeQuests: [],
    questRoundExpiresAt: 0,

    meta: {
      lastSaved: now,
      version: "0.5.0",
    },
  };
}

/** シャーレの初期データを生成 */
export function createPetriDish(id, now = Date.now(), dishTypeId = "dish_normal") {
  return {
    id,
    dishTypeId,
    bacteriaId: null,
    count: 0,
    environmentOverride: {
      temperature: "medium",
      ph: "neutral",
    },
    lastUpdated: now,
  };
}

/** シャーレ容量を取得（アップグレードレベルに応じて倍増） */
export function getPetriDishCapacity(state) {
  return getBaseCapacity() * Math.pow(2, state.upgrades.petriDishCapacity - 1);
}

/** 培養地の質倍率を取得（レベル×0.005の加算） */
export function getMediumQualityMultiplier(state) {
  const level = state.upgrades.mediumQuality || 1;
  return 1.0 + (level - 1) * 0.005;
}

/** 環境ボーナス倍率を取得（環境制御レベルに応じて上昇） */
export function getEnvironmentBonus(state) {
  return getEnvMatchBonus() + (state.upgrades.environmentControl - 1) * getEnvBonusPerLevel();
}

/**
 * レベルアップ報酬のステータスブーストを適用した菌データを返す
 * @param {object} bacteria - 元の菌データ
 * @param {object} state - ゲーム状態
 * @returns {object} ブースト適用済みの菌データ（ブーストがなければ元のまま）
 */
export function getBoostedBacteria(bacteria, state) {
  const boosts = state.bacteriaStatBoosts;
  if (!boosts) return bacteria;

  const id = bacteria.id;
  const growthBoost = boosts[`${id}_growth`] || 0;
  const adaptBoost = boosts[`${id}_adaptability`] || 0;
  const prodBoost = boosts[`${id}_productivity`] || 0;

  if (growthBoost === 0 && adaptBoost === 0 && prodBoost === 0) return bacteria;

  return {
    ...bacteria,
    stats: {
      ...bacteria.stats,
      growth: bacteria.stats.growth + growthBoost,
      adaptability: bacteria.stats.adaptability + adaptBoost,
      productivity: bacteria.stats.productivity + prodBoost,
    },
  };
}

/** ストックに菌を追加 */
export function addToStock(state, bacteriaId, amount) {
  if (!state.stock[bacteriaId]) {
    state.stock[bacteriaId] = 0;
  }
  state.stock[bacteriaId] += amount;
}

/** ストックから菌を消費（足りなければfalseを返す） */
export function removeFromStock(state, bacteriaId, amount) {
  if ((state.stock[bacteriaId] || 0) < amount) {
    return false;
  }
  state.stock[bacteriaId] -= amount;
  if (state.stock[bacteriaId] === 0) {
    delete state.stock[bacteriaId];
  }
  return true;
}
