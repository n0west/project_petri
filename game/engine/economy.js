/**
 * economy.js — 通貨・納品・購入の処理
 * DOMに一切依存しない純粋な計算関数
 */

import { removeFromStock } from "./gameState.js";
import { getEconomyBasePrices, getProductivityDivisor, getMinStockReserve } from "./balanceManager.js";

/**
 * 1個体あたりの納品価格を計算する
 * 計算式: 基本価格 × (生産性 / 50)
 * @param {object} bacteria - 菌データ
 * @returns {number} 1個体あたりの価格
 */
export function calcUnitPrice(bacteria) {
  const basePrices = getEconomyBasePrices();
  const basePrice = basePrices[bacteria.rarity] || 1;
  return basePrice * (bacteria.stats.productivity / getProductivityDivisor());
}

/**
 * 納品で得られる総額を計算する
 * @param {object} bacteria - 菌データ
 * @param {number} amount - 納品個体数
 * @returns {number} 総収入
 */
export function calcDeliveryIncome(bacteria, amount) {
  return Math.floor(calcUnitPrice(bacteria) * amount);
}

/**
 * 菌を納品して通貨を獲得する
 * @param {object} state - ゲーム全体の状態
 * @param {string} bacteriaId - 納品する菌のID
 * @param {object} bacteria - 菌データ
 * @param {number} amount - 納品する個体数（0で全量納品）
 * @returns {{ success: boolean, income: number, amount: number }}
 */
export function deliver(state, bacteriaId, bacteria, amount = 0) {
  const available = state.stock[bacteriaId] || 0;
  if (available <= 0) {
    return { success: false, income: 0, amount: 0 };
  }

  // 最低10個体はストックに残す（詰み防止）
  const maxDeliverable = Math.max(0, available - getMinStockReserve());
  if (maxDeliverable <= 0) {
    return { success: false, income: 0, amount: 0 };
  }

  const deliverAmount = (amount <= 0 || amount > maxDeliverable)
    ? maxDeliverable
    : Math.floor(amount);

  const income = calcDeliveryIncome(bacteria, deliverAmount);

  const removed = removeFromStock(state, bacteriaId, deliverAmount);
  if (!removed) {
    return { success: false, income: 0, amount: 0 };
  }

  state.player.money += income;

  return { success: true, income, amount: deliverAmount };
}

/**
 * 通貨を消費する（購入などの汎用処理）
 * @param {object} state - ゲーム全体の状態
 * @param {number} cost - 消費額
 * @returns {boolean} 成功したかどうか
 */
export function spendMoney(state, cost) {
  if (state.player.money < cost) return false;
  state.player.money -= cost;
  return true;
}
