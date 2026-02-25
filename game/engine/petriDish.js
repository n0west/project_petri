/**
 * petriDish.js — シャーレの培養・増殖計算
 * DOMに一切依存しない純粋な計算関数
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
 * 密度係数を計算する（容量付近で増殖が鈍化）
 * @param {number} currentCount - 現在の個体数
 * @param {number} capacity - シャーレ容量
 * @returns {number} 0〜1の鈍化率（1=フルスピード、0=停止）
 */
export function calcDensityFactor(currentCount, capacity) {
  if (capacity <= 0) return 0;
  const density = Math.min(currentCount / capacity, 1);
  return 1 - density * density;
}

/**
 * 増殖効率を計算する（環境倍率×培養地の質×密度係数の総合評価）
 * @param {object} bacteria - 菌データ
 * @param {object} dishEnv - シャーレの環境
 * @param {number} envBonus - 環境制御ボーナス
 * @param {number} mediumMultiplier - 培養地の質倍率
 * @param {number} currentCount - 現在の個体数
 * @param {number} capacity - シャーレ容量
 * @returns {number} 効率値（環境最適＋密度0%で最大）
 */
export function calcGrowthEfficiency(bacteria, dishEnv, envBonus, mediumMultiplier, currentCount, capacity) {
  const envMultiplier = calcEnvironmentMultiplier(
    bacteria.environment, dishEnv, bacteria.stats.adaptability, envBonus
  );
  const densityFactor = calcDensityFactor(currentCount, capacity);
  return envMultiplier * mediumMultiplier * densityFactor;
}

/**
 * 1秒あたりの増殖数を計算する
 * @param {number} currentCount - 現在の個体数
 * @param {number} effectiveGrowth - 実効増殖力
 * @param {number} [densityFactor=1] - 密度係数（0〜1）
 * @returns {number} 1秒あたりの増殖数
 */
export function calcGrowthPerSecond(currentCount, effectiveGrowth, densityFactor = 1) {
  return currentCount * (effectiveGrowth / getGrowthDivisor()) * densityFactor;
}

/**
 * 1秒あたりの死亡数を計算する（密度依存 + 最低保証）
 * 密度が高いほど死亡率が増加する。
 * 個体数10以上では最低0.01/秒の死亡が発生する（菌の新陳代謝）。
 * 個体数10未満では密度依存のみ（復帰可能性を保証）。
 * @param {number} currentCount - 現在の個体数
 * @param {number} deathRate - 菌の死亡率ステータス (0-100)
 * @param {number} capacity - シャーレ容量
 * @returns {number} 1秒あたりの死亡数
 */
export function calcDeathPerSecond(currentCount, deathRate, capacity) {
  if (capacity <= 0 || deathRate <= 0) return 0;
  const density = currentCount / capacity;
  const densityDeath = currentCount * (deathRate / getGrowthDivisor()) * density;
  // 個体数10以上で最低0.01/秒を保証（低密度でも新陳代謝が見える）
  if (currentCount >= 10) {
    return Math.max(0.01, densityDeath);
  }
  return densityDeath;
}

/**
 * 1秒あたりの正味増減数を計算する（増殖 - 死亡）
 * @param {number} currentCount - 現在の個体数
 * @param {number} effectiveGrowth - 実効増殖力
 * @param {number} deathRate - 菌の死亡率ステータス
 * @param {number} capacity - シャーレ容量
 * @returns {number} 1秒あたりの正味増減数
 */
export function calcNetGrowthPerSecond(currentCount, effectiveGrowth, deathRate, capacity) {
  const densityFactor = calcDensityFactor(currentCount, capacity);
  const growth = calcGrowthPerSecond(currentCount, effectiveGrowth, densityFactor);
  const death = calcDeathPerSecond(currentCount, deathRate, capacity);
  return growth - death;
}

/**
 * 均衡点を計算する（増殖と死亡が釣り合う個体数）
 * effectiveGrowth * (1 - x²) = deathRate * x  (x = count/capacity)
 * → effectiveGrowth * x² + deathRate * x - effectiveGrowth = 0
 * @param {number} effectiveGrowth - 実効増殖力
 * @param {number} deathRate - 菌の死亡率ステータス
 * @param {number} capacity - シャーレ容量
 * @returns {number} 均衡個体数
 */
export function calcEquilibriumPoint(effectiveGrowth, deathRate, capacity) {
  if (deathRate <= 0) return capacity;
  if (effectiveGrowth <= 0) return 0;

  const a = effectiveGrowth;
  const b = deathRate;
  const c = -effectiveGrowth;
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return 0;

  const x = (-b + Math.sqrt(discriminant)) / (2 * a);
  return Math.max(0, Math.min(1, x)) * capacity;
}

/**
 * リアルタイム更新: 1tick（1秒）分の増殖を計算する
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
  const densityFactor = calcDensityFactor(dish.count, capacity);
  const growth = calcGrowthPerSecond(dish.count, effectiveGrowth, densityFactor);
  const deathRate = bacteria.stats.deathRate || 0;
  const death = calcDeathPerSecond(dish.count, deathRate, capacity);
  const newCount = dish.count + growth - death;

  // floatのまま保持（低増殖力の菌が永久に増えないバグを防ぐ。表示時にfloorする）
  return Math.max(0, Math.min(newCount, capacity));
}

/**
 * オフライン増殖: 放置時間分の増殖を一括計算する
 * 計算式: newCount = currentCount × (1 + effectiveGrowth/1000) ^ elapsedSeconds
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
  const growthPerTick = effectiveGrowth / getGrowthDivisor();
  const deathRate = bacteria.stats.deathRate || 0;
  const deathPerTick = deathRate / getGrowthDivisor();

  // 密度鈍化・死亡があるため、1秒ずつシミュレーション（最大86400秒=24時間）
  let count = dish.count;
  for (let t = 0; t < elapsedSeconds; t++) {
    const df = calcDensityFactor(count, capacity);
    const density = count / capacity;
    const growth = count * growthPerTick * df;
    const death = count * deathPerTick * density;
    count += growth - death;
    if (count >= capacity) { count = capacity; break; }
    if (count <= 0) { count = 0; break; }
  }

  return count;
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
 * @param {object} dish - シャーレ状態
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
