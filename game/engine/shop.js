/**
 * shop.js — ショップアイテム定義・購入判定
 * DOMに一切依存しない純粋な計算関数
 */

import { spendMoney } from "./economy.js";
import { createPetriDish, addToStock } from "./gameState.js";
import { getBalanceConfig } from "./balanceManager.js";

/** アップグレードの表示情報（name/description）。価格はbalanceConfigから取得 */
const UPGRADE_LABELS = {
  petriDishSlots:    { name: "シャーレ追加",   description: "培養枠 +1" },
  petriDishCapacity: { name: "シャーレ容量UP", description: "各シャーレの上限 ×2" },
  microscope:        { name: "顕微鏡強化",     description: "将来: 変異率UP" },
  environmentControl:{ name: "環境制御強化",   description: "環境ボーナス +5%" },
  harvestAmount:     { name: "採取量UP",       description: "タップ採取量UP" },
  mediumQuality:     { name: "培養地の質",     description: "増殖速度 +0.5%" },
  autoHarvest:       { name: "自動回収システム", description: "60秒ごとに自動で採取する", initialLevel: 0 },
};

/** balanceConfigの価格情報とラベルをマージしてUPGRADE_DEFSを生成 */
function getUpgradeDefs() {
  const bc = getBalanceConfig();
  const defs = {};
  for (const [id, label] of Object.entries(UPGRADE_LABELS)) {
    const prices = bc.upgrades?.[id] || {};
    defs[id] = {
      ...label,
      basePrice: prices.basePrice ?? 100,
      priceMultiplier: prices.priceMultiplier ?? 2,
      maxLevel: prices.maxLevel ?? 5,
      unlockLevel: prices.unlockLevel ?? 1,
      priceList: prices.priceList ?? null,
    };
  }
  return defs;
}

/**
 * アップグレードの現在の価格を計算する
 * 計算式: basePrice × priceMultiplier ^ (currentLevel - 1)
 * @param {string} upgradeId - アップグレードID
 * @param {number} currentLevel - 現在のレベル
 * @returns {number} 価格
 */
export function getUpgradePrice(upgradeId, currentLevel) {
  const def = getUpgradeDefs()[upgradeId];
  if (!def) return Infinity;
  // priceListがある場合は直接参照（currentLevel=1がindex=0）
  if (def.priceList && def.priceList[currentLevel - 1] !== undefined) {
    return def.priceList[currentLevel - 1];
  }
  // レベル0始まりのアップグレードはcurrentLevel=0でbasePrice
  const exponent = Math.max(0, currentLevel - 1);
  return Math.floor(def.basePrice * Math.pow(def.priceMultiplier, exponent));
}

/**
 * アップグレード情報を取得する
 * @param {string} upgradeId - アップグレードID
 * @param {object} state - ゲーム全体の状態
 * @returns {{ name, description, price, currentLevel, maxLevel, canBuy }}
 */
export function getUpgradeInfo(upgradeId, state) {
  const def = getUpgradeDefs()[upgradeId];
  if (!def) return null;

  const labLevel = state.player?.labLevel || 1;
  const unlockLevel = def.unlockLevel ?? 1;
  const locked = unlockLevel > labLevel;

  const currentLevel = state.upgrades[upgradeId] ?? def.initialLevel ?? 1;
  const isMaxed = currentLevel >= def.maxLevel;
  const price = isMaxed ? null : getUpgradePrice(upgradeId, currentLevel);

  return {
    id: upgradeId,
    name: def.name,
    description: def.description,
    price,
    currentLevel,
    maxLevel: def.maxLevel,
    isMaxed,
    locked,
    unlockLevel,
    canBuy: !isMaxed && !locked && state.player.money >= price,
  };
}

/**
 * 全アップグレードの情報を一覧で取得する
 * @param {object} state - ゲーム全体の状態
 * @returns {Array} アップグレード情報の配列
 */
export function getAllUpgradeInfo(state) {
  return Object.keys(getUpgradeDefs()).map(id => getUpgradeInfo(id, state));
}

/**
 * アップグレードを購入する
 * @param {object} state - ゲーム全体の状態
 * @param {string} upgradeId - アップグレードID
 * @returns {{ success: boolean, message: string }}
 */
export function buyUpgrade(state, upgradeId) {
  const def = getUpgradeDefs()[upgradeId];
  if (!def) {
    return { success: false, message: "不明なアップグレードです" };
  }

  const currentLevel = state.upgrades[upgradeId] ?? def.initialLevel ?? 1;
  if (currentLevel >= def.maxLevel) {
    return { success: false, message: "最大レベルに達しています" };
  }

  const price = getUpgradePrice(upgradeId, currentLevel);
  if (!spendMoney(state, price)) {
    return { success: false, message: "通貨が足りません" };
  }

  state.upgrades[upgradeId] = currentLevel + 1;

  // シャーレ追加の場合、新しいシャーレを作成
  if (upgradeId === "petriDishSlots") {
    const newId = state.petriDishes.length + 1;
    state.petriDishes.push(createPetriDish(newId));
  }

  return { success: true, message: `${def.name} をレベル${currentLevel + 1}に強化しました` };
}

/**
 * 菌を購入する
 * @param {object} state - ゲーム全体の状態
 * @param {object} bacteria - 菌データ（bacteria.jsonの1エントリ）
 * @returns {{ success: boolean, message: string }}
 */
export function buyBacteria(state, bacteria) {
  if (bacteria.price <= 0) {
    return { success: false, message: "この菌は購入できません" };
  }

  if (!spendMoney(state, bacteria.price)) {
    return { success: false, message: "通貨が足りません" };
  }

  addToStock(state, bacteria.id, 10);

  return { success: true, message: `${bacteria.name} を10個体獲得しました` };
}

/**
 * ショップで購入可能な菌の一覧を取得する
 * @param {Array} bacteriaList - 全菌データの配列
 * @param {object} state - ゲーム全体の状態
 * @returns {Array} 購入可能な菌情報の配列
 */
export function getAvailableBacteria(bacteriaList, state) {
  const labLevel = state.player?.labLevel || 1;
  return bacteriaList
    .filter(b => b.unlockCondition === "shop" && b.price > 0)
    .map(b => {
      const locked = (b.unlockLevel || 1) > labLevel;
      return {
        ...b,
        locked,
        canBuy: !locked && state.player.money >= b.price,
      };
    });
}
