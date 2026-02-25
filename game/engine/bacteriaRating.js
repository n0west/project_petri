/**
 * bacteriaRating.js — 菌ステータスのSS-Gランク評価
 * DOMに一切依存しない純粋な計算関数
 */

const RATING_THRESHOLDS = [
  { min: 90, label: "SS" },
  { min: 80, label: "S" },
  { min: 70, label: "A" },
  { min: 60, label: "B" },
  { min: 50, label: "C" },
  { min: 40, label: "D" },
  { min: 30, label: "E" },
  { min: 20, label: "F" },
];

/**
 * ステータス数値をランクに変換
 * @param {number} value - ステータス値 (0-100)
 * @returns {string} ランク文字列
 */
export function getStatRating(value) {
  for (const { min, label } of RATING_THRESHOLDS) {
    if (value >= min) return label;
  }
  return "G";
}

/**
 * 菌の全ステータスランクを取得
 * @param {object} bacteria - 菌データ
 * @returns {{ growth: string, adaptability: string, productivity: string }}
 */
export function getBacteriaRatings(bacteria) {
  // 生命力はdeathRateの逆転（低deathRate=高生命力）: 100 - deathRate
  const vitalityValue = 100 - (bacteria.stats.deathRate || 0);
  return {
    growth: getStatRating(bacteria.stats.growth),
    adaptability: getStatRating(bacteria.stats.adaptability),
    productivity: getStatRating(bacteria.stats.productivity),
    vitality: getStatRating(vitalityValue),
  };
}

/**
 * 環境を「中温・中性」形式にフォーマット
 * @param {object} environment - { temperature, ph }
 * @returns {string}
 */
export function formatEnvironment(environment) {
  const tempLabels = { low: "低温", medium: "中温", high: "高温" };
  const phLabels = { acidic: "酸性", neutral: "中性", alkaline: "アルカリ性" };
  const t = tempLabels[environment.temperature] || environment.temperature;
  const p = phLabels[environment.ph] || environment.ph;
  return `${t}・${p}`;
}
