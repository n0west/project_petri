/**
 * dishTypes.js — シャーレタイプの管理
 * DOMに一切依存しない純粋な計算関数
 */

/**
 * シャーレの実効環境を取得する
 * 固定タイプはdishTypeの環境を返す。フリーはdish.environmentOverrideを返す
 * @param {object} dish - シャーレ状態
 * @param {object} dishType - dishTypes.jsonの1エントリ
 * @returns {object} { temperature, ph }
 */
export function getDishEnvironment(dish, dishType) {
  if (!dishType) {
    return dish.environmentOverride || { temperature: "medium", ph: "neutral" };
  }
  if (!dishType.isFixed && dish.environmentOverride) {
    return dish.environmentOverride;
  }
  return dishType.environment;
}

/**
 * 解放可能なシャーレタイプ一覧を取得
 * @param {Array} dishTypeList - 全dishTypeデータ
 * @param {object} state - ゲーム全体の状態
 * @returns {Array} 未解放かつコストを満たすタイプ
 */
export function getUnlockableDishTypes(dishTypeList, state) {
  const unlocked = state.unlockedDishTypes || [];
  return dishTypeList.filter(dt =>
    !unlocked.includes(dt.id) &&
    dt.contributionCost > 0 &&
    (state.player.contributionPoints || 0) >= dt.contributionCost
  );
}

/**
 * シャーレタイプを解放する
 * @param {object} state - ゲーム全体の状態
 * @param {object} dishType - 解放するdishType
 * @returns {boolean} 成功したか
 */
export function unlockDishType(state, dishType) {
  const cp = state.player.contributionPoints || 0;
  if (cp < dishType.contributionCost) return false;
  if (state.unlockedDishTypes.includes(dishType.id)) return false;

  state.player.contributionPoints = cp - dishType.contributionCost;
  state.unlockedDishTypes.push(dishType.id);
  return true;
}

/**
 * シャーレのタイプを変更する
 * @param {object} dish - シャーレ状態
 * @param {string} dishTypeId - 新しいタイプID
 * @param {Array} unlockedTypes - 解放済みタイプIDの配列
 * @returns {boolean} 成功したか
 */
export function changeDishType(dish, dishTypeId, unlockedTypes) {
  if (!unlockedTypes.includes(dishTypeId)) return false;
  dish.dishTypeId = dishTypeId;
  return true;
}
