/**
 * saveLoad.js — localStorage へのセーブ・ロード
 * DOMに依存しないが、localStorageを使用する（ブラウザ環境前提）
 */

import { createInitialState } from "./gameState.js";

const SAVE_KEY = "baiyou_lab_save";
const CURRENT_VERSION = "0.5.0";

/**
 * ゲーム状態をlocalStorageに保存する
 * @param {object} state - ゲーム全体の状態
 * @returns {boolean} 成功したかどうか
 */
export function saveGame(state) {
  try {
    state.meta.lastSaved = Date.now();
    const json = JSON.stringify(state);
    localStorage.setItem(SAVE_KEY, json);
    return true;
  } catch (e) {
    console.error("セーブに失敗しました:", e);
    return false;
  }
}

/**
 * localStorageからゲーム状態を復元する
 * @returns {object|null} 復元した状態、またはデータがない場合null
 */
export function loadGame() {
  try {
    const json = localStorage.getItem(SAVE_KEY);
    if (!json) return null;

    const data = JSON.parse(json);
    return migrate(data);
  } catch (e) {
    console.error("ロードに失敗しました:", e);
    return null;
  }
}

/**
 * セーブデータを削除する
 * @returns {boolean} 成功したかどうか
 */
export function deleteSave() {
  try {
    localStorage.removeItem(SAVE_KEY);
    return true;
  } catch (e) {
    console.error("セーブデータの削除に失敗しました:", e);
    return false;
  }
}

/**
 * セーブデータが存在するか確認する
 * @returns {boolean}
 */
export function hasSaveData() {
  return localStorage.getItem(SAVE_KEY) !== null;
}

/** 環境からdishTypeIdを推定する */
function inferDishTypeId(env) {
  if (!env) return "dish_normal";
  const t = env.temperature || "medium";
  const p = env.ph || "neutral";
  const map = {
    "medium_neutral": "dish_normal",
    "medium_acidic": "dish_acid",
    "medium_alkaline": "dish_alkaline",
    "low_neutral": "dish_cold",
    "high_neutral": "dish_hot",
    "low_acidic": "dish_cold_acid",
    "low_alkaline": "dish_cold_alkaline",
    "high_acidic": "dish_hot_acid",
    "high_alkaline": "dish_hot_alkaline",
  };
  return map[`${t}_${p}`] || "dish_normal";
}

/**
 * セーブデータのバージョンマイグレーション
 * @param {object} data - 読み込んだセーブデータ
 * @returns {object} マイグレーション済みのデータ
 */
function migrate(data) {
  const version = data.meta?.version || "0.0.0";

  if (version === CURRENT_VERSION) return data;

  const defaults = createInitialState();

  // v0.2.0 → v0.3.0: シャーレタイプ・貢献ポイント・依頼システム追加
  if (!data.player) data.player = defaults.player;
  if (data.player.contributionPoints === undefined) {
    data.player.contributionPoints = 0;
  }

  if (!data.petriDishes) data.petriDishes = defaults.petriDishes;
  if (!data.stock) data.stock = defaults.stock;
  if (!data.upgrades) data.upgrades = defaults.upgrades;
  if (!data.meta) data.meta = defaults.meta;

  // upgrades に新しいキーが追加された場合の補完
  for (const key of Object.keys(defaults.upgrades)) {
    if (data.upgrades[key] === undefined) {
      data.upgrades[key] = defaults.upgrades[key];
    }
  }

  // シャーレにdishTypeId・environmentOverrideを補完
  const inferredTypes = new Set();
  for (const dish of data.petriDishes) {
    if (!dish.dishTypeId) {
      // 旧形式: dish.environmentから推定
      const oldEnv = dish.environment || { temperature: "medium", ph: "neutral" };
      dish.dishTypeId = inferDishTypeId(oldEnv);
      dish.environmentOverride = { ...oldEnv };
      delete dish.environment;
    }
    if (!dish.environmentOverride) {
      dish.environmentOverride = { temperature: "medium", ph: "neutral" };
    }
    inferredTypes.add(dish.dishTypeId);
  }

  // unlockedDishTypesを補完
  if (!data.unlockedDishTypes) {
    data.unlockedDishTypes = ["dish_normal", ...inferredTypes];
    // 重複除去
    data.unlockedDishTypes = [...new Set(data.unlockedDishTypes)];
  }

  // activeQuestsを補完
  if (!data.activeQuests) {
    data.activeQuests = [];
  }

  // v0.3.0 → v0.4.0: 自動回収スイッチ追加
  if (data.autoHarvestEnabled === undefined) {
    data.autoHarvestEnabled = true;
  }

  // v0.4.0 → EXP/レベルシステム追加
  if (data.player.exp === undefined) {
    data.player.exp = 0;
  }
  if (data.player.labLevel === undefined) {
    data.player.labLevel = 1;
  }

  // v0.5.0 → 菌強化ブースト追加
  if (data.bacteriaStatBoosts === undefined) {
    data.bacteriaStatBoosts = {};
  }

  // dish_free廃止: dish_normalにマイグレーション
  for (const dish of data.petriDishes) {
    if (dish.dishTypeId === "dish_free") {
      dish.dishTypeId = "dish_normal";
      dish.environmentOverride = { temperature: "medium", ph: "neutral" };
    }
  }
  if (data.unlockedDishTypes) {
    data.unlockedDishTypes = data.unlockedDishTypes.filter(id => id !== "dish_free");
  }

  data.meta.version = CURRENT_VERSION;
  return data;
}
