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
    },

    petriDishes: [
      createPetriDish(1, now),
    ],

    stock: {},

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

    meta: {
      lastSaved: now,
      version: "0.4.0",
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

/** 培養地の質倍率を取得（レベル×0.01の加算） */
export function getMediumQualityMultiplier(state) {
  const level = state.upgrades.mediumQuality || 1;
  return 1.0 + (level - 1) * 0.01;
}

/** 環境ボーナス倍率を取得（環境制御レベルに応じて上昇） */
export function getEnvironmentBonus(state) {
  return getEnvMatchBonus() + (state.upgrades.environmentControl - 1) * getEnvBonusPerLevel();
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
