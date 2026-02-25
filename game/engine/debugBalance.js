/**
 * debugBalance.js — バランス可視化デバッグツール
 * ブラウザコンソールから window.debugBalance() で実行
 * ゲーム全体の数値バランスをシミュレーションしてテーブル表示する
 */

import { getBalanceConfig, getGrowthDivisor, getBaseCapacity, getEnvMatchBonus, getHarvestAmounts } from "./balanceManager.js";
import { calcEnvironmentMultiplier, calcDensityFactor, calcDeathPerSecond, calcEquilibriumPoint, calcEffectiveGrowth } from "./petriDish.js";

/**
 * 菌ごとの容量到達時間をシミュレーション
 * @param {object} bacteria - 菌データ
 * @param {number} capacity - シャーレ容量
 * @param {number} envBonus - 環境ボーナス
 * @param {number} mediumMultiplier - 培養地の質倍率
 * @param {boolean} optimalEnv - 最適環境かどうか
 * @returns {{ timeToCapacity: number, halfTime: number, peakGrowthPerSec: number }}
 */
function simulateGrowth(bacteria, capacity, envBonus, mediumMultiplier, optimalEnv) {
  const divisor = getGrowthDivisor();
  const dishEnv = optimalEnv ? bacteria.environment : { temperature: "medium", ph: "neutral" };
  const envMul = calcEnvironmentMultiplier(bacteria.environment, dishEnv, bacteria.stats.adaptability, envBonus);
  const effectiveGrowth = bacteria.stats.growth * envMul * mediumMultiplier;
  const growthPerTick = effectiveGrowth / divisor;
  const deathRate = bacteria.stats.deathRate || 0;
  const deathPerTick = deathRate / divisor;

  let count = 10; // 初期配置数
  let time = 0;
  let halfTime = -1;
  let peakGps = 0;
  let equilibriumTime = -1;
  const maxTime = 7200; // 最大2時間

  // 理論均衡点
  const eqPoint = calcEquilibriumPoint(effectiveGrowth, deathRate, capacity);

  while (count < capacity && time < maxTime) {
    const df = calcDensityFactor(count, capacity);
    const density = count / capacity;
    const gps = count * growthPerTick * df;
    const dps = deathRate > 0 ? Math.max(count >= 10 ? 0.01 : 0, count * deathPerTick * density) : 0;
    const netGps = gps - dps;
    if (gps > peakGps) peakGps = gps;
    count += netGps;
    if (count >= capacity * 0.5 && halfTime < 0) halfTime = time;
    // 均衡点到達判定（理論値の95%以上かつネット増殖が十分小さい）
    if (equilibriumTime < 0 && eqPoint > 0 && count >= eqPoint * 0.95) equilibriumTime = time;
    if (count <= 0) { count = 0; break; }
    time++;
  }

  return {
    timeToCapacity: time >= maxTime ? Infinity : time,
    halfTime: halfTime < 0 ? Infinity : halfTime,
    peakGrowthPerSec: peakGps,
    equilibriumPoint: eqPoint,
    equilibriumTime: equilibriumTime < 0 ? Infinity : equilibriumTime,
  };
}

/**
 * メインのデバッグ出力関数
 * @param {Array} bacteriaList - 全菌データ
 * @param {object} state - ゲーム全体の状態（任意、なければデフォルト想定）
 */
export function debugBalance(bacteriaList, state) {
  const bc = getBalanceConfig();
  const capacity = getBaseCapacity();
  const envBonus = getEnvMatchBonus();
  const harvestAmounts = getHarvestAmounts();

  console.log("%c=== バランスデバッグ ===", "font-weight:bold;font-size:14px;color:#4fc3f7");
  console.log("Growth Divisor:", getGrowthDivisor());
  console.log("Base Capacity:", capacity);
  console.log("Env Match Bonus:", envBonus);
  console.log("Harvest Amounts:", harvestAmounts);

  // --- 増殖シミュレーション ---
  console.log("\n%c[増殖シミュレーション] 初期10個体 → 容量到達", "font-weight:bold;color:#7EC8A0");

  const growthTable = bacteriaList.map(b => {
    const optimal = simulateGrowth(b, capacity, envBonus, 1.0, true);
    const normal = simulateGrowth(b, capacity, envBonus, 1.0, false);
    const fmt = v => v === Infinity ? ">7200" : v;
    const fmtMin = v => v === Infinity ? ">120" : (v / 60).toFixed(1);

    return {
      "菌名": b.name,
      "growth": b.stats.growth,
      "deathRate": b.stats.deathRate || 0,
      "均衡点": Math.floor(optimal.equilibriumPoint),
      "均衡到達(秒)": fmt(optimal.equilibriumTime),
      "最適(秒)": fmt(optimal.timeToCapacity),
      "最適(分)": fmtMin(optimal.timeToCapacity),
      "50%到達(秒)": fmt(optimal.halfTime),
      "ピーク増殖/秒": optimal.peakGrowthPerSec.toFixed(2),
      "非最適(秒)": fmt(normal.timeToCapacity),
      "非最適(分)": fmtMin(normal.timeToCapacity),
    };
  });
  console.table(growthTable);

  // --- 収入シミュレーション ---
  console.log("\n%c[収入シミュレーション] 容量到達→全採取→納品", "font-weight:bold;color:#F4D03F");

  const basePrices = bc.economy?.basePrices || {};
  const prodDiv = bc.economy?.productivityDivisor || 50;

  const incomeTable = bacteriaList.map(b => {
    const unitPrice = (basePrices[b.rarity] || 1) * (b.stats.productivity / prodDiv);
    const fullHarvest = capacity - 10; // 10個残す
    const income = Math.floor(unitPrice * fullHarvest);

    const optimal = simulateGrowth(b, capacity, envBonus, 1.0, true);
    const cycleTime = optimal.timeToCapacity;
    const incomePerMin = cycleTime > 0 && cycleTime !== Infinity
      ? (income / (cycleTime / 60)).toFixed(1)
      : "N/A";

    return {
      "菌名": b.name,
      "単価": unitPrice.toFixed(2),
      "容量分収入": income,
      "サイクル(秒)": cycleTime === Infinity ? ">7200" : cycleTime,
      "収入/分": incomePerMin,
    };
  });
  console.table(incomeTable);

  // --- アップグレード価格表 ---
  console.log("\n%c[アップグレード価格表]", "font-weight:bold;color:#e94560");

  const upgrades = bc.upgrades || {};
  const upgradeTable = [];
  for (const [id, u] of Object.entries(upgrades)) {
    const prices = [];
    for (let lv = 1; lv <= Math.min(u.maxLevel, 10); lv++) {
      const exp = Math.max(0, lv - 1);
      prices.push(Math.floor(u.basePrice * Math.pow(u.priceMultiplier, exp)));
    }
    upgradeTable.push({
      "ID": id,
      "初期価格": u.basePrice,
      "倍率": u.priceMultiplier,
      "最大Lv": u.maxLevel,
      "Lv1-10価格": prices.join(" → "),
    });
  }
  console.table(upgradeTable);

  // --- マイルストーン分析 ---
  console.log("\n%c[マイルストーン分析] 初期菌で各アップグレードに必要なサイクル数", "font-weight:bold;color:#C4A6E8");

  const initialBacteria = bacteriaList.find(b => b.unlockCondition === "initial");
  if (initialBacteria) {
    const unitPrice = (basePrices[initialBacteria.rarity] || 1) * (initialBacteria.stats.productivity / prodDiv);
    const fullIncome = Math.floor(unitPrice * (capacity - 10));
    const optimal = simulateGrowth(initialBacteria, capacity, envBonus, 1.0, true);
    const cycleTimeSec = optimal.timeToCapacity;

    const milestoneTable = [];
    for (const [id, u] of Object.entries(upgrades)) {
      const price = u.basePrice;
      const cycles = Math.ceil(price / fullIncome);
      const totalTime = cycles * cycleTimeSec;

      milestoneTable.push({
        "アップグレード": id,
        "Lv1価格": price,
        "必要サイクル": cycles,
        "合計時間(秒)": totalTime,
        "合計時間(分)": (totalTime / 60).toFixed(1),
      });
    }
    console.table(milestoneTable);
    console.log(`基準菌: ${initialBacteria.name} | 1サイクル収入: ${fullIncome}G | サイクル時間: ${cycleTimeSec}秒`);
  }

  console.log("\n%c=== デバッグ終了 ===", "font-weight:bold;font-size:14px;color:#4fc3f7");
}
