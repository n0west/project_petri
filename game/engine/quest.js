/**
 * quest.js — 依頼システム
 * DOMに一切依存しない純粋な計算関数
 */

import { removeFromStock } from "./gameState.js";
import { getQuestConfig, getMinStockReserve } from "./balanceManager.js";
import { addExp } from "./levelUp.js";

/** 簡易乱数（min-max整数） */
function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * ランダムな依頼を生成する
 * @param {Array} bacteriaList - 全菌データ
 * @param {object} state - ゲーム全体の状態
 * @param {number} now - 現在のタイムスタンプ(ms)
 * @returns {object|null} 生成された依頼、または生成不可の場合null
 */
export function generateQuest(bacteriaList, state, now = Date.now()) {
  // ストックに存在するか、購入可能な菌から選ぶ
  const candidates = bacteriaList.filter(b => {
    const inStock = (state.stock[b.id] || 0) > 0;
    const isInitial = b.unlockCondition === "initial";
    const isShop = b.unlockCondition === "shop";
    return inStock || isInitial || isShop;
  });

  if (candidates.length === 0) return null;

  const qc = getQuestConfig();
  const bacteria = candidates[randInt(0, candidates.length - 1)];
  const amounts = qc.requiredAmounts[bacteria.rarity] || qc.requiredAmounts.common;
  const rewardRate = (qc.rewardPerUnit && qc.rewardPerUnit[bacteria.rarity]) || 0.3;
  const requiredAmount = randInt(amounts.min, amounts.max);
  const reward = Math.ceil(requiredAmount * rewardRate);

  return {
    id: `quest_${now}_${Math.random().toString(36).slice(2, 8)}`,
    bacteriaId: bacteria.id,
    bacteriaName: bacteria.name,
    requiredAmount,
    reward,
    createdAt: now,
    expiresAt: now + (qc.durationMs || 1800000),
  };
}

/**
 * 依頼を達成する（ストックから消費、貢献ポイント付与）
 * @param {object} state - ゲーム全体の状態
 * @param {object} quest - 依頼データ
 * @returns {{ success: boolean, message: string }}
 */
export function completeQuest(state, quest) {
  const stock = state.stock[quest.bacteriaId] || 0;
  const available = Math.max(0, stock - getMinStockReserve());

  if (available < quest.requiredAmount) {
    return { success: false, message: "ストックが足りません（保持分10を除く）" };
  }

  if (!removeFromStock(state, quest.bacteriaId, quest.requiredAmount)) {
    return { success: false, message: "ストックの消費に失敗しました" };
  }

  // EXPとして付与（レベルアップ判定も含む）
  const expResult = addExp(state, quest.reward);

  // activeQuestsから削除
  state.activeQuests = state.activeQuests.filter(q => q.id !== quest.id);

  return { success: true, message: `${quest.reward} EXP を獲得しました`, levelsGained: expResult.levelsGained };
}

/**
 * 依頼が期限切れかどうか
 * @param {object} quest - 依頼データ
 * @param {number} now - 現在のタイムスタンプ
 * @returns {boolean}
 */
export function isQuestExpired(quest, now = Date.now()) {
  return now >= quest.expiresAt;
}

/**
 * 依頼の残り時間を取得する
 * @param {object} quest - 依頼データ
 * @param {number} now - 現在のタイムスタンプ
 * @returns {number} 残り時間（ミリ秒）。0以下なら期限切れ
 */
export function getQuestRemainingTime(quest, now = Date.now()) {
  return Math.max(0, quest.expiresAt - now);
}

/**
 * アクティブな依頼を更新する（期限切れ削除＋新規生成）
 * @param {object} state - ゲーム全体の状態
 * @param {Array} bacteriaList - 全菌データ
 * @param {number} now - 現在のタイムスタンプ
 */
export function updateActiveQuests(state, bacteriaList, now = Date.now()) {
  if (!state.activeQuests) state.activeQuests = [];

  // 期限切れを削除
  state.activeQuests = state.activeQuests.filter(q => !isQuestExpired(q, now));

  // 空きスロットを新規依頼で埋める
  const maxActive = getQuestConfig().maxActive || 2;
  while (state.activeQuests.length < maxActive) {
    const quest = generateQuest(bacteriaList, state, now);
    if (!quest) break;
    state.activeQuests.push(quest);
  }
}
