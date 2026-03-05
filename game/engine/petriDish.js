/**
 * petriDish.js — シャーレの培養・増殖計算
 * DOMに一切依存しない純粋な計算関数
 *
 * 【増殖モデル v2】
 * 生命力(vitality)が均衡点を決定し、増殖力(growth)が到達速度を決定する。
 * Δcount/sec = (effectiveGrowth² / growthDivisor) × (均衡点 - 現在数)
 * オフライン解析解: count(t) = eq - (eq - count₀) × exp(-λt)
 */

import { getPetriDishCapacity, getEnvironmentBonus, getMediumQualityMultiplier, addToStock, getBoostedBacteria } from "./gameState.js";
import { getGrowthDivisor, getMaxOfflineSeconds, getEnvMismatchBase, getAdaptabilityScale } from "./balanceManager.js";

/**
 * 環境倍率を計算する
 * @param {object} bacteriaEnv - 菌の適性環境 { temperature, ph }
 * @param {object} dishEnv - シャーレの環境設定 { temperature, ph }
 * @param {number} adaptability - 菌の適応力 (0-100)
 * @param {number} envBonus - 環境制御レベルによるボーナス倍率 (1.2, 1.25, ...)
 * @returns {number} 環境倍率
 */
export function calcEnvironmentMultiplier(bacteriaEnv, dishEnv, adaptability, envBonus) {
  let multiplier = 1.0;

  const mismatchBase = getEnvMismatchBase();
  const adaptScale = getAdaptabilityScale();

  // 温度
  if (bacteriaEnv.temperature === dishEnv.temperature) {
    multiplier *= envBonus;
  } else {
    multiplier *= (mismatchBase + adaptability / adaptScale);
  }

  // pH
  if (bacteriaEnv.ph === dishEnv.ph) {
    multiplier *= envBonus;
  } else {
    multiplier *= (mismatchBase + adaptability / adaptScale);
  }

  return multiplier;
}

/**
 * 実効増殖力を計算する
 * @param {object} bacteria - 菌データ（bacteria.jsonの1エントリ）
 * @param {object} dishEnv - シャーレの環境設定
 * @param {number} envBonus - 環境制御レベルによるボーナス倍率
 * @param {number} [mediumMultiplier=1] - 培養地の質倍率
 * @returns {number} 実効増殖力
 */
export function calcEffectiveGrowth(bacteria, dishEnv, envBonus, mediumMultiplier = 1) {
  const baseGrowth = bacteria.stats.growth;
  const envMultiplier = calcEnvironmentMultiplier(
    bacteria.environment,
    dishEnv,
    bacteria.stats.adaptability,
    envBonus
  );
  return baseGrowth * envMultiplier * mediumMultiplier;
}

/**
 * 均衡点を計算する（生命力のみで決まるキャパシティに対する割合）
 * 最低25%保証、生命力100で100%
 * formula: capacity × (vitality × 0.75 + 25) / 100
 * @param {number} vitality - 菌の生命力ステータス (0-100)
 * @param {number} capacity - シャーレ容量
 * @returns {number} 均衡個体数
 */
export function calcEquilibriumPoint(vitality, capacity) {
  return capacity * (vitality * 0.75 + 25) / 100;
}

/**
 * 増殖効率を計算する（環境倍率×培養地の質の総合評価）
 * @param {object} bacteria - 菌データ
 * @param {object} dishEnv - シャーレの環境
 * @param {number} envBonus - 環境制御ボーナス
 * @param {number} mediumMultiplier - 培養地の質倍率
 * @returns {number} 効率値（両環境一致+培養地Lv1で1.44）
 */
export function calcGrowthEfficiency(bacteria, dishEnv, envBonus, mediumMultiplier) {
  const envMultiplier = calcEnvironmentMultiplier(
    bacteria.environment, dishEnv, bacteria.stats.adaptability, envBonus
  );
  return envMultiplier * mediumMultiplier;
}

/**
 * 1秒あたりの正味増減数を計算する（均衡点への指数的接近）
 * @param {number} currentCount - 現在の個体数
 * @param {number} effectiveGrowth - 実効増殖力
 * @param {number} vitality - 菌の生命力ステータス (0-100)
 * @param {number} capacity - シャーレ容量
 * @returns {number} 1秒あたりの正味増減数
 */
export function calcNetGrowthPerSecond(currentCount, effectiveGrowth, vitality, capacity) {
  const lambda = (effectiveGrowth * effectiveGrowth) / getGrowthDivisor();
  const equilibrium = calcEquilibriumPoint(vitality, capacity);
  return lambda * (equilibrium - currentCount);
}

/**
 * リアルタイム更新: 1tick（1秒）分の増殖を計算する
 * Δcount = λ × (均衡点 - 現在数)  where λ = effectiveGrowth² / growthDivisor
 * @param {object} dish - シャーレ状態
 * @param {object} bacteria - 菌データ
 * @param {object} state - ゲーム全体の状態
 * @param {object} [dishEnv] - シャーレの環境（省略時はdish.environmentOverride）
 * @returns {number} 更新後の個体数
 */
export function tickGrowth(dish, bacteria, state, dishEnv) {
  if (!bacteria || dish.count <= 0) return dish.count;

  const boosted = getBoostedBacteria(bacteria, state);
  const capacity = getPetriDishCapacity(state);
  const env = dishEnv || dish.environmentOverride || { temperature: "medium", ph: "neutral" };
  const envBonus = getEnvironmentBonus(state);
  const mediumMultiplier = getMediumQualityMultiplier(state);
  const effectiveGrowth = calcEffectiveGrowth(boosted, env, envBonus, mediumMultiplier);

  const vitality = bacteria.stats.vitality ?? 50;
  const equilibriumCount = calcEquilibriumPoint(vitality, capacity);
  const lambda = (effectiveGrowth * effectiveGrowth) / getGrowthDivisor();
  const delta = lambda * (equilibriumCount - dish.count);

  // floatのまま保持（低増殖力の菌が永久に増えないバグを防ぐ。表示時にfloorする）
  return Math.max(0, Math.min(dish.count + delta, capacity));
}

/**
 * オフライン増殖: 放置時間分の増殖を解析解で一括計算する
 * count(t) = eq - (eq - count₀) × exp(-λt)
 * ループ不要で正確、かつ長時間オフラインも正しく計算できる
 * @param {object} dish - シャーレ状態
 * @param {object} bacteria - 菌データ
 * @param {object} state - ゲーム全体の状態
 * @param {number} now - 現在のタイムスタンプ(ms)
 * @param {object} [dishEnv] - シャーレの環境（省略時はdish.environmentOverride）
 * @returns {number} 更新後の個体数
 */
export function calcOfflineGrowth(dish, bacteria, state, now = Date.now(), dishEnv) {
  if (!bacteria || dish.count <= 0) return dish.count;

  const elapsedMs = now - dish.lastUpdated;
  if (elapsedMs <= 0) return dish.count;

  let elapsedSeconds = elapsedMs / 1000;
  elapsedSeconds = Math.min(elapsedSeconds, getMaxOfflineSeconds());

  const boosted = getBoostedBacteria(bacteria, state);
  const capacity = getPetriDishCapacity(state);
  if (dish.count >= capacity) return capacity;

  const env = dishEnv || dish.environmentOverride || { temperature: "medium", ph: "neutral" };
  const envBonus = getEnvironmentBonus(state);
  const mediumMultiplier = getMediumQualityMultiplier(state);
  const effectiveGrowth = calcEffectiveGrowth(boosted, env, envBonus, mediumMultiplier);

  const vitality = bacteria.stats.vitality ?? 50;
  const equilibriumCount = calcEquilibriumPoint(vitality, capacity);
  const lambda = (effectiveGrowth * effectiveGrowth) / getGrowthDivisor();

  // 解析解: count(t) = eq - (eq - count₀) × exp(-λt)
  const newCount = equilibriumCount - (equilibriumCount - dish.count) * Math.exp(-lambda * elapsedSeconds);

  return Math.max(0, Math.min(newCount, capacity));
}

/**
 * シャーレに菌を配置する
 * @param {object} dish - シャーレ状態
 * @param {string} bacteriaId - 配置する菌のID
 * @returns {boolean} 成功したかどうか
 */
export function placeBacteria(dish, bacteriaId) {
  if (dish.bacteriaId !== null) return false;
  dish.bacteriaId = bacteriaId;
  dish.count = 10; // 初期個体数
  dish.lastUpdated = Date.now();
  return true;
}

/**
 * シャーレから菌を除去する（空にする）
 * @param {object} dish - シャー���状態
 */
export function clearDish(dish) {
  dish.bacteriaId = null;
  dish.count = 0;
  dish.lastUpdated = Date.now();
}

/**
 * シャーレから菌を採取してストックに移す
 * @param {object} state - ゲーム全体の状態
 * @param {object} dish - シャーレ状態
 * @param {number} amount - 採取量（0で全量採取）
 * @returns {number} 実際に採取した量
 */
export function harvest(state, dish, amount = 0) {
  if (!dish.bacteriaId || dish.count <= 0) return 0;

  // 採取量を整数に（ストックは整数管理）
  const available = Math.floor(dish.count);
  if (available <= 0) return 0;

  const harvestAmount = (amount <= 0 || amount > available)
    ? available
    : Math.floor(amount);

  dish.count -= harvestAmount;
  addToStock(state, dish.bacteriaId, harvestAmount);

  if (dish.count < 0) {
    dish.count = 0;
  }

  return harvestAmount;
}

/**
 * シャーレの環境設定を変更する（フリーシャーレ専用）
 * @param {object} dish - シャーレ状態
 * @param {object} env - 新しい環境設定 { temperature?, ph? }
 */
export function setEnvironment(dish, env) {
  if (!dish.environmentOverride) {
    dish.environmentOverride = { temperature: "medium", ph: "neutral" };
  }
  if (env.temperature) {
    dish.environmentOverride.temperature = env.temperature;
  }
  if (env.ph) {
    dish.environmentOverride.ph = env.ph;
  }
}
