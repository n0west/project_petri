/**
 * levelUp.js — レベルアップシステム
 * EXPカーブ、報酬テーブル、レベル判定を管理する
 * DOMに一切依存しない純粋な計算関数
 */

import { addToStock, createPetriDish } from "./gameState.js";

/** EXPカーブの基本値 */
const EXP_BASE = 100;

/** EXPカーブの増加率（等比） */
const EXP_RATIO = 1.4;

/**
 * 指定レベルに到達するために必要な累計EXP
 * Lv1: 0, Lv2: 100, Lv3: 240, ...
 */
export function getTotalExpForLevel(level) {
  if (level <= 1) return 0;
  let total = 0;
  for (let i = 1; i < level; i++) {
    total += Math.floor(EXP_BASE * Math.pow(EXP_RATIO, i - 1));
  }
  return total;
}

/**
 * 次のレベルに必要なEXP増分
 */
export function getExpToNextLevel(currentLevel) {
  return Math.floor(EXP_BASE * Math.pow(EXP_RATIO, currentLevel - 1));
}

/**
 * 現在のEXP総量からレベルを計算する
 */
export function calcLevelFromExp(totalExp) {
  let level = 1;
  let accumulated = 0;
  while (true) {
    const needed = Math.floor(EXP_BASE * Math.pow(EXP_RATIO, level - 1));
    if (accumulated + needed > totalExp) break;
    accumulated += needed;
    level++;
  }
  return level;
}

// === 報酬テーブル ===

/**
 * 確定報酬の定義（節目レベル）
 * priority が高いほど優先される（同レベルに複数該当時）
 */
const MILESTONE_REWARDS = [
  { level: 2,  priority: 10, type: "new_dish_slot", label: "追加シャーレ", description: "シャーレスロットを1つ追加" },
  { level: 5,  priority: 10, type: "new_bacteria", bacteriaId: "kin_006", label: "新しい菌: ヒカリモス", description: "発光する小型菌を獲得" },
  { level: 10, priority: 10, type: "new_bacteria", bacteriaId: "kin_007", label: "新しい菌: メタモルフ", description: "適応力に優れた中型菌を獲得" },
  { level: 15, priority: 10, type: "new_bacteria", bacteriaId: "kin_008", label: "新しい菌: アビスコア", description: "高い生産性を持つ大型菌を獲得" },
];

/**
 * ランダム報酬のプール定義
 */
const RANDOM_REWARD_POOL = [
  { type: "growth_up",     label: "増殖効率UP",   description: "全シャーレの増殖速度 +5%",  weight: 1.0 },
  { type: "harvest_up",    label: "採取効率UP",   description: "採取量 +20%",              weight: 1.0 },
  { type: "capacity_up",   label: "容量UP",       description: "シャーレ容量 +10%",        weight: 1.0 },
  { type: "bacteria_stat", label: "菌強化",       description: "所持菌のステータスを強化",  weight: 0.8 },
];

/**
 * 指定レベルの確定報酬を取得する（なければnull）
 * 複数該当時はpriorityが最も高いものを返す
 */
export function getMilestoneReward(level) {
  const matches = MILESTONE_REWARDS.filter(r => r.level === level);
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.priority - a.priority);
  return matches[0];
}

/**
 * 指定レベルの報酬候補を2つ生成する
 * - 確定報酬レベルの場合: 確定報酬1つのみ（選択なし）
 * - それ以外: ランダム報酬プールから2つ選出
 *
 * @param {number} level - レベルアップ先のレベル
 * @param {object} state - ゲーム状態（菌強化候補の判定用）
 * @param {Array} bacteriaList - 菌データリスト
 * @returns {{ isMilestone: boolean, choices: Array }}
 */
export function generateRewardChoices(level, state, bacteriaList) {
  const milestone = getMilestoneReward(level);
  if (milestone) {
    return { isMilestone: true, choices: [milestone] };
  }

  // ランダム報酬から2つ選出（重複なし）
  const pool = [...RANDOM_REWARD_POOL];

  // 菌強化: 所持菌がなければプールから除外
  const ownedBacteriaIds = Object.keys(state.stock || {});
  if (ownedBacteriaIds.length === 0) {
    const idx = pool.findIndex(r => r.type === "bacteria_stat");
    if (idx !== -1) pool.splice(idx, 1);
  }

  // 重み付きランダム選出
  const choices = [];
  for (let i = 0; i < 2 && pool.length > 0; i++) {
    const totalWeight = pool.reduce((sum, r) => sum + r.weight, 0);
    let rand = Math.random() * totalWeight;
    let selected = pool[0];
    for (const r of pool) {
      rand -= r.weight;
      if (rand <= 0) {
        selected = r;
        break;
      }
    }
    choices.push({ ...selected });
    pool.splice(pool.indexOf(selected), 1);
  }

  // 菌強化が選ばれた場合、対象菌をランダムに決定
  for (const choice of choices) {
    if (choice.type === "bacteria_stat" && ownedBacteriaIds.length > 0) {
      const targetId = ownedBacteriaIds[Math.floor(Math.random() * ownedBacteriaIds.length)];
      const targetBacteria = bacteriaList.find(b => b.id === targetId);
      if (targetBacteria) {
        const statTypes = ["growth", "adaptability", "productivity"];
        const stat = statTypes[Math.floor(Math.random() * statTypes.length)];
        const statLabels = { growth: "増殖力", adaptability: "適応力", productivity: "生産性" };
        choice.targetBacteriaId = targetId;
        choice.targetStat = stat;
        choice.label = `${targetBacteria.name}の${statLabels[stat]}強化`;
        choice.description = `${targetBacteria.name}の${statLabels[stat]}を +10`;
      }
    }
  }

  return { isMilestone: false, choices };
}

/**
 * 報酬を適用する
 * @param {object} state - ゲーム状態
 * @param {object} reward - 選択された報酬
 * @param {Array} bacteriaList - 菌データリスト
 * @returns {{ success: boolean, message: string }}
 */
export function applyReward(state, reward, bacteriaList) {
  switch (reward.type) {
    case "new_bacteria": {
      addToStock(state, reward.bacteriaId, 10);
      return { success: true, message: `${reward.label} — 10個体を獲得！` };
    }

    case "new_dish_slot": {
      state.upgrades.petriDishSlots = (state.upgrades.petriDishSlots || 1) + 1;
      state.petriDishes.push(createPetriDish(state.petriDishes.length + 1));
      return { success: true, message: "新しいシャーレが追加されました！" };
    }

    case "unlock_auto_harvest": {
      // autoHarvestレベルを1に（まだ0なら）
      if ((state.upgrades.autoHarvest || 0) < 1) {
        state.upgrades.autoHarvest = 1;
      }
      return { success: true, message: "自動回収システムが解放されました！" };
    }

    case "growth_up": {
      // 増殖効率の恒久バフ（培養地の質レベルを+5相当）
      state.upgrades.mediumQuality = (state.upgrades.mediumQuality || 1) + 5;
      return { success: true, message: "全シャーレの増殖速度が上昇！" };
    }

    case "harvest_up": {
      // 採取量レベルを+1
      state.upgrades.harvestAmount = (state.upgrades.harvestAmount || 1) + 1;
      return { success: true, message: "採取量が上昇！" };
    }

    case "capacity_up": {
      // 容量レベルを+1
      state.upgrades.petriDishCapacity = (state.upgrades.petriDishCapacity || 1) + 1;
      return { success: true, message: "シャーレ容量が拡大！" };
    }

    case "bacteria_stat": {
      // 特定菌のステータスを強化
      if (!state.bacteriaStatBoosts) {
        state.bacteriaStatBoosts = {};
      }
      const key = `${reward.targetBacteriaId}_${reward.targetStat}`;
      state.bacteriaStatBoosts[key] = (state.bacteriaStatBoosts[key] || 0) + 10;
      return { success: true, message: `${reward.label}！` };
    }

    default:
      return { success: false, message: "不明な報酬です" };
  }
}

/**
 * EXPを加算し、レベルアップを判定する
 * @param {object} state - ゲーム状態
 * @param {number} amount - 加算するEXP量
 * @returns {{ levelsGained: number[], newLevel: number }}
 */
export function addExp(state, amount) {
  const oldLevel = state.player.labLevel || 1;
  state.player.exp = (state.player.exp || 0) + amount;
  const newLevel = calcLevelFromExp(state.player.exp);

  const levelsGained = [];
  for (let lv = oldLevel + 1; lv <= newLevel; lv++) {
    levelsGained.push(lv);
  }

  state.player.labLevel = newLevel;
  return { levelsGained, newLevel };
}
