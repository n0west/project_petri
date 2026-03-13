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
 * @param {boolean} ownedOnly - trueのとき所持菌（ストックあり）のみから選ぶ
 * @param {number|null} roundExpiresAt - ラウンド共通の期限(ms)。nullの場合はnow+durationMs
 * @returns {object|null} 生成された依頼、または生成不可の場合null
 */
export function generateQuest(bacteriaList, state, now = Date.now(), ownedOnly = false, roundExpiresAt = null) {
  // ownedOnly=true のとき所持菌のみ。所持菌が0種なら通常候補にフォールバック
  const ownedCandidates = bacteriaList.filter(b => (state.stock[b.id] || 0) > 0);
  const allCandidates = bacteriaList.filter(b => {
    const inStock = (state.stock[b.id] || 0) > 0;
    const isInitial = b.unlockCondition === "initial";
    const isShop = b.unlockCondition === "shop";
    return inStock || isInitial || isShop;
  });
  const candidates = (ownedOnly && ownedCandidates.length > 0) ? ownedCandidates : allCandidates;

  if (candidates.length === 0) return null;

  const qc = getQuestConfig();
  const bacteria = candidates[randInt(0, candidates.length - 1)];
  const amounts = qc.requiredAmounts[bacteria.rarity] || qc.requiredAmounts.common;
  const rewardRate = (qc.rewardPerUnit && qc.rewardPerUnit[bacteria.rarity]) || 0.3;

  // ラボレベルに応じて要求量をスケール: 5レベルごとに×3倍
  // Lv1-5:×1, Lv6-10:×3, Lv11-15:×9, Lv16-20:×27 ...
  const labLevel = state.player?.labLevel || 1;
  const levelTier = Math.floor((labLevel - 1) / 5);
  const levelMultiplier = Math.pow(3, levelTier);

  const baseAmount = randInt(amounts.min, amounts.max);
  // 1の位を0に揃える（端数なし）
  const requiredAmount = Math.max(10, Math.round(Math.round(baseAmount * levelMultiplier) / 10) * 10);
  const reward = Math.ceil(requiredAmount * rewardRate);

  return {
    id: `quest_${now}_${Math.random().toString(36).slice(2, 8)}`,
    bacteriaId: bacteria.id,
    bacteriaName: bacteria.name,
    requiredAmount,
    reward,
    createdAt: now,
    expiresAt: roundExpiresAt ?? (now + (qc.durationMs || 1800000)),
  };
}

/**
 * 依頼を達成する（ストックから消費、EXP付与）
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
 * ラウンドの残り時間を取得する
 * @param {object} state - ゲーム全体の状態
 * @param {number} now - 現在のタイムスタンプ
 * @returns {number} 残り時間（ミリ秒）。0以下なら期限切れ
 */
export function getRoundRemainingTime(state, now = Date.now()) {
  return Math.max(0, (state.questRoundExpiresAt || 0) - now);
}

/**
 * 依頼の残り時間を取得する（後方互換用。getRoundRemainingTimeを推奨）
 * @param {object} quest - 依頼データ
 * @param {number} now - 現在のタイムスタンプ
 * @returns {number} 残り時間（ミリ秒）
 */
export function getQuestRemainingTime(quest, now = Date.now()) {
  return Math.max(0, quest.expiresAt - now);
}

/**
 * アクティブな依頼をラウンド制で更新する
 * - ラウンド期限切れ or 未開始 → 4枠全リセット＆再生成
 * - ラウンド有効中 → 何もしない（達成後の空スロットは次ラウンドまで空のまま）
 * @param {object} state - ゲーム全体の状態
 * @param {Array} bacteriaList - 全菌データ
 * @param {number} now - 現在のタイムスタンプ
 */
export function updateActiveQuests(state, bacteriaList, now = Date.now()) {
  if (!state.activeQuests) state.activeQuests = [];

  const qc = getQuestConfig();
  const maxActive = qc.maxActive || 4;
  const durationMs = qc.durationMs || 1800000;

  // ラウンド期限切れ or 未開始 → 4枠全リセット
  if (!state.questRoundExpiresAt || now >= state.questRoundExpiresAt) {
    state.activeQuests = [];
    state.questRoundExpiresAt = now + durationMs;

    // 前半は所持菌優先（2/4枠）、後半は全候補から
    const ownedTarget = Math.floor(maxActive / 2);
    for (let i = 0; i < maxActive; i++) {
      const quest = generateQuest(bacteriaList, state, now + i, i < ownedTarget, state.questRoundExpiresAt);
      if (quest) state.activeQuests.push(quest);
    }
  }
  // ラウンド有効中 → 空スロットは埋めない
}
