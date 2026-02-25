/**
 * gameLoop.js — メインループ（毎秒の更新処理）
 * DOMに一切依存しない。コールバックで外部に通知する。
 */

import { tickGrowth, calcOfflineGrowth, harvest } from "./petriDish.js";
import { updateActiveQuests } from "./quest.js";
import { getHarvestAmounts, getAutoIntervalTicks } from "./balanceManager.js";

/**
 * ゲームループを管理するクラス
 */
export class GameLoop {
  /**
   * @param {object} state - ゲーム全体の状態
   * @param {function} getBacteria - bacteriaId → 菌データを返す関数
   * @param {function} [onTick] - 毎tick呼ばれるコールバック(state)
   * @param {function} [getDishEnv] - dish → 環境を返す関数
   * @param {Array} [bacteriaList] - 全菌データ（クエスト生成用）
   */
  constructor(state, getBacteria, onTick = null, getDishEnv = null, bacteriaList = []) {
    this.state = state;
    this.getBacteria = getBacteria;
    this.onTick = onTick;
    this.getDishEnv = getDishEnv;
    this.bacteriaList = bacteriaList;
    this._intervalId = null;
    this._tickCount = 0;
  }

  /** ループを開始する（1秒間隔） */
  start() {
    if (this._intervalId !== null) return;

    this._intervalId = setInterval(() => {
      this.tick();
    }, 1000);
  }

  /** ループを停止する */
  stop() {
    if (this._intervalId === null) return;
    clearInterval(this._intervalId);
    this._intervalId = null;
  }

  /** 1tick分の処理を実行する */
  tick() {
    const now = Date.now();
    this._tickCount++;

    for (const dish of this.state.petriDishes) {
      if (!dish.bacteriaId || dish.count <= 0) continue;

      const bacteria = this.getBacteria(dish.bacteriaId);
      if (!bacteria) continue;

      const dishEnv = this.getDishEnv ? this.getDishEnv(dish) : undefined;
      dish.count = tickGrowth(dish, bacteria, this.state, dishEnv);
      dish.lastUpdated = now;

    }

    // 自動回収: N tick(1分)ごとに各シャーレからN個回収
    const autoInterval = getAutoIntervalTicks();
    if (this._tickCount % autoInterval === 0 && this.state.upgrades.autoHarvest >= 1 && this.state.autoHarvestEnabled !== false) {
      const harvestLevel = this.state.upgrades.harvestAmount || 1;
      const amounts = getHarvestAmounts();
      const amount = amounts[Math.min(harvestLevel - 1, amounts.length - 1)];
      for (const dish of this.state.petriDishes) {
        if (!dish.bacteriaId || dish.count <= 1) continue;
        // 菌数が回収量を下回る場合は採取しない
        if (Math.floor(dish.count) < amount) continue;
        const actual = Math.min(amount, Math.floor(dish.count) - 1);
        if (actual > 0) harvest(this.state, dish, actual);
      }
    }

    // autoIntervalと同じ間隔でクエスト更新
    if (this._tickCount % autoInterval === 0) {
      updateActiveQuests(this.state, this.bacteriaList, now);
    }

    if (this.onTick) {
      this.onTick(this.state);
    }
  }

  /** オフライン分の増殖を全シャーレに反映する */
  applyOfflineProgress(now = Date.now()) {
    // 自動回収計算用に、増殖反映前の各シャーレの経過時間を保存
    const elapsedMap = new Map();
    for (const dish of this.state.petriDishes) {
      elapsedMap.set(dish.id, now - dish.lastUpdated);
    }

    for (const dish of this.state.petriDishes) {
      if (!dish.bacteriaId || dish.count <= 0) continue;

      const bacteria = this.getBacteria(dish.bacteriaId);
      if (!bacteria) continue;

      const dishEnv = this.getDishEnv ? this.getDishEnv(dish) : undefined;
      dish.count = calcOfflineGrowth(dish, bacteria, this.state, now, dishEnv);
      dish.lastUpdated = now;
    }

    // オフライン中の自動回収: 経過分数ぶん回収
    if (this.state.upgrades.autoHarvest >= 1 && this.state.autoHarvestEnabled !== false) {
      const harvestLevel = this.state.upgrades.harvestAmount || 1;
      const amounts = getHarvestAmounts();
      const amount = amounts[Math.min(harvestLevel - 1, amounts.length - 1)];
      for (const dish of this.state.petriDishes) {
        if (!dish.bacteriaId || dish.count <= 1) continue;
        if (Math.floor(dish.count) < amount) continue;
        const elapsedMs = elapsedMap.get(dish.id) || 0;
        const elapsedMinutes = Math.floor(Math.min(elapsedMs, 24 * 60 * 60 * 1000) / 60000);
        const totalHarvest = amount * elapsedMinutes;
        const actual = Math.min(totalHarvest, Math.floor(dish.count) - 1);
        if (actual > 0) harvest(this.state, dish, actual);
      }
    }

    // オフライン復帰時にクエストも更新
    updateActiveQuests(this.state, this.bacteriaList, now);
  }

  /** ループが動作中かどうか */
  get isRunning() {
    return this._intervalId !== null;
  }

  /** 経過したtick数 */
  get tickCount() {
    return this._tickCount;
  }
}
