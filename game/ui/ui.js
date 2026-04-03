/**
 * ui.js — engine のデータを HTML に反映する橋渡し
 * DOM操作はすべてここに集約する
 */

import { createInitialState, getPetriDishCapacity, getEnvironmentBonus, getMediumQualityMultiplier, addToStock, getBoostedBacteria } from "../engine/gameState.js";
import { calcEffectiveGrowth, calcGrowthEfficiency, calcNetGrowthPerSecond, calcEquilibriumPoint, clearDish, harvest, setEnvironment } from "../engine/petriDish.js";
import { calcDeliveryIncome, calcUnitPrice, deliver } from "../engine/economy.js";
import { getAllUpgradeInfo, buyUpgrade, buyBacteria, getAvailableBacteria } from "../engine/shop.js";
import { saveGame, loadGame } from "../engine/saveLoad.js";
import { GameLoop } from "../engine/gameLoop.js";
import { PetriRenderer } from "../renderer/petriRenderer.js";
import { getDishEnvironment, unlockDishType, changeDishType } from "../engine/dishTypes.js";
import { getBacteriaRatings, formatEnvironment } from "../engine/bacteriaRating.js";
import { completeQuest, getQuestRemainingTime, getRoundRemainingTime, updateActiveQuests } from "../engine/quest.js";
import { setBalanceConfig, getHarvestAmounts } from "../engine/balanceManager.js";
import { debugBalance } from "../engine/debugBalance.js";
import { addExp, generateRewardChoices, applyReward, getExpToNextLevel, getTotalExpForLevel, getMilestoneReward } from "../engine/levelUp.js";
import { audioManager } from "../audio/audioManager.js";

// === 定数 ===
const CANVAS_SIZE = 220;
const AUTO_SAVE_INTERVAL = 30000;
const SWIPE_THRESHOLD = 50;
const MAX_DISH_SLIDES = 5;

const ENV_LABELS = {
  temperature: { low: "低温", medium: "中温", high: "高温" },
  ph: { acidic: "酸性", neutral: "中性", alkaline: "アルカリ性" },
};

// 環境アイコンSVG（design/Icons の単体アイコンをインライン化、currentColorで色制御）
const ENV_ICON_SVGS = {
  temperature: {
    low:    `<svg width="24" height="12" viewBox="0 0 24 12" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="4.5" y="0.5" width="3" height="11" rx="1.5" stroke="currentColor"/><rect x="10.5" y="3.5" width="3" height="8" rx="1.5" stroke="currentColor"/><rect x="16.5" y="6.5" width="3" height="5" rx="1.5" fill="currentColor" stroke="currentColor"/></svg>`,
    medium: `<svg width="24" height="12" viewBox="0 0 24 12" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="4.5" y="0.5" width="3" height="11" rx="1.5" stroke="currentColor"/><rect x="10.5" y="3.5" width="3" height="8" rx="1.5" fill="currentColor" stroke="currentColor"/><rect x="16.5" y="6.5" width="3" height="5" rx="1.5" stroke="currentColor"/></svg>`,
    high:   `<svg width="24" height="12" viewBox="0 0 24 12" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="4.5" y="0.5" width="3" height="11" rx="1.5" fill="currentColor" stroke="currentColor"/><rect x="10.5" y="3.5" width="3" height="8" rx="1.5" stroke="currentColor"/><rect x="16.5" y="6.5" width="3" height="5" rx="1.5" stroke="currentColor"/></svg>`,
  },
  ph: {
    acidic:   `<svg width="24" height="12" viewBox="0 0 24 12" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 6C4 4.89543 4.89543 4 6 4H10V8H6C4.89543 8 4 7.10457 4 6V6Z" fill="currentColor" stroke="currentColor"/><rect x="10" y="4" width="5" height="4" stroke="currentColor"/><path d="M15 4H18C19.1046 4 20 4.89543 20 6V6C20 7.10457 19.1046 8 18 8H15V4Z" stroke="currentColor"/></svg>`,
    neutral:  `<svg width="24" height="12" viewBox="0 0 24 12" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 6C4 4.89543 4.89543 4 6 4H9V8H6C4.89543 8 4 7.10457 4 6V6Z" stroke="currentColor"/><rect x="9" y="4" width="6" height="4" fill="currentColor" stroke="currentColor"/><path d="M15 4H18C19.1046 4 20 4.89543 20 6V6C20 7.10457 19.1046 8 18 8H15V4Z" stroke="currentColor"/></svg>`,
    alkaline: `<svg width="24" height="12" viewBox="0 0 24 12" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M20 6C20 4.89543 19.1046 4 18 4H14V8H18C19.1046 8 20 7.10457 20 6V6Z" fill="currentColor" stroke="currentColor"/><rect width="5" height="4" transform="matrix(-1 0 0 1 14 4)" stroke="currentColor"/><path d="M9 4H6C4.89543 4 4 4.89543 4 6V6C4 7.10457 4.89543 8 6 8H9V4Z" stroke="currentColor"/></svg>`,
  },
};

const TEMP_VALUES = ["low", "medium", "high"];
const PH_VALUES = ["acidic", "neutral", "alkaline"];

/** 環境値の距離を計算（0=一致, 1=隣接, 2=対角） */
function getEnvDistance(type, a, b) {
  const order = type === "temperature" ? TEMP_VALUES : PH_VALUES;
  return Math.abs(order.indexOf(a) - order.indexOf(b));
}

// 依頼グリッドのスロット数（常に4枠表示）
const QUEST_GRID_SLOTS = 4;

// === 背景色テーマ ===
const BG_COLORS = [
  {
    id: "black",
    name: "ブラック",
    desc: "デフォルト",
    price: 0,
    swatchColor: "#32323e", /* テーマを象徴するイメージカラー（実背景色より視認性高） */
    vars: { "--bg-primary": "#0f0f1a", "--bg-header": "#0a0a14", "--bg-card": "#0e0e0e", "--bg-card-alt": "#1a1a1a", "--grid-color": "rgba(255,255,255,0.05)" },
  },
  {
    id: "blueprint",
    name: "ブループリント",
    desc: "深海の青",
    price: 500,
    swatchColor: "#1e5fa0", /* テーマを象徴するイメージカラー（深海ブルー） */
    vars: { "--bg-primary": "#0a1f3a", "--bg-header": "#06182e", "--bg-card": "#0d2444", "--bg-card-alt": "#0e2a50", "--grid-color": "rgba(100,180,255,0.10)" },
  },
  {
    id: "forest",
    name: "フォレスト",
    desc: "深緑の闇",
    price: 500,
    swatchColor: "#1e6b33", /* テーマを象徴するイメージカラー（深緑） */
    vars: { "--bg-primary": "#0a1a0f", "--bg-header": "#061208", "--bg-card": "#0d2010", "--bg-card-alt": "#0e2412", "--grid-color": "rgba(0,200,80,0.07)" },
  },
  {
    id: "purple",
    name: "ディープパープル",
    desc: "宇宙の紫",
    price: 800,
    swatchColor: "#5c2d91", /* テーマを象徴するイメージカラー（宇宙パープル） */
    vars: { "--bg-primary": "#15082a", "--bg-header": "#0e0520", "--bg-card": "#1a0c30", "--bg-card-alt": "#1e1038", "--grid-color": "rgba(180,100,255,0.08)" },
  },
  {
    id: "cream",
    name: "クリーム",
    desc: "明るい研究室",
    price: 800,
    swatchColor: "#c8b89a", /* テーマを象徴するイメージカラー（温かみのある中間トーン） */
    vars: {
      "--bg-primary":          "#f0ece2",
      "--bg-header":           "#e2dcd0",
      "--bg-card":             "#f9f4ea",   /* #ffffffより落ち着いたクリーム色 */
      "--bg-card-alt":         "#ede8de",
      "--bg-card-hover":       "#e0d8cc",
      "--grid-color":          "rgba(0,0,0,0.04)",
      "--text-primary":        "#2e1f0a",   /* 暖色系の濃い茶色 */
      "--text-secondary":      "#7a5c3a",   /* 暖色系の中間トーン */
      "--text-muted":          "#b09878",   /* 暖色系の薄めトーン */
      "--money-color":         "#2e1f0a",
      "--border":              "rgba(62, 40, 15, 0.14)",  /* 暖色系ブラウン */
      "--border-subtle":       "rgba(62, 40, 15, 0.07)",
      "--badge-bg":            "rgba(62, 40, 15, 0.07)",
      "--glass-border":        "rgba(62, 40, 15, 0.14)",
      "--glass-shadow-light":  "rgba(255,255,255,0.8)",
      "--glass-shadow-dark":   "rgba(62, 40, 15, 0.12)",
      "--success":             "#2a7a50",
      "--icon-filter":         "invert(1) sepia(0.4)", /* 白SVGを黒に反転し暖色を付加 */
      "--mini-dish-border":    "rgba(62, 40, 15, 0.20)",
      "--mini-dish-bg":        "rgba(255,255,255,0.60)",
    },
  },
];

const BG_COLOR_OWNED_KEY = "petri_owned_colors";
const BG_COLOR_ACTIVE_KEY = "petri_active_color";

function getOwnedColors() {
  try { return JSON.parse(localStorage.getItem(BG_COLOR_OWNED_KEY)) || ["black"]; } catch { return ["black"]; }
}
function saveOwnedColors(list) { localStorage.setItem(BG_COLOR_OWNED_KEY, JSON.stringify(list)); }
function getActiveColorId() { return localStorage.getItem(BG_COLOR_ACTIVE_KEY) || "black"; }
function saveActiveColorId(id) { localStorage.setItem(BG_COLOR_ACTIVE_KEY, id); }

// テーマ切り替え時にリセットが必要な変数一覧（:root のデフォルト値に戻す）
const THEME_RESETTABLE_VARS = [
  "--bg-card-hover", "--text-primary", "--text-secondary", "--text-muted",
  "--money-color", "--border", "--border-subtle", "--badge-bg",
  "--glass-border", "--glass-shadow-light", "--glass-shadow-dark",
  "--success", "--icon-filter",
  "--mini-dish-border", "--mini-dish-bg",
];

function applyBgColor(colorId) {
  const color = BG_COLORS.find(c => c.id === colorId);
  if (!color) return;
  // まず上書き可能な変数をインラインスタイルから削除（:root 値に戻す）
  for (const key of THEME_RESETTABLE_VARS) {
    document.documentElement.style.removeProperty(key);
  }
  // テーマ固有の変数を適用
  for (const [key, val] of Object.entries(color.vars)) {
    document.documentElement.style.setProperty(key, val);
  }
  // renderer のキャンバス背景切り替え用（"white" = ライトテーマ）
  document.documentElement.dataset.theme = colorId === "cream" ? "white" : "";
}

function getHarvestAmountsTable() {
  return getHarvestAmounts();
}

// === グローバル状態 ===
let state;
let bacteriaList = [];
let bacteriaMap = {};
let dishTypeList = [];
let dishTypeMap = {};
let gameLoop;
let renderer = null;
let selectedDishIndex = 0;
let currentPanel = "lab"; // "lab" | "storage" | "shop"
let currentShopTab = "upgrade"; // "upgrade" | "bacteria" | "custom"
let questModalOpen = false;

// スワイプ状態
let swipeStartX = 0;
let isSwiping = false;
let tapStartX = 0;
let tapStartY = 0;
let hasMoved = false;

// 長押し採取用
let longPressTimer = null;
let longPressInterval = null;
let longPressCount = 0;
const LONG_PRESS_DELAY = 300;
const LONG_PRESS_INTERVALS = [300, 200, 150, 100];
const LONG_PRESS_ACCEL_EVERY = 3;

// 売却モーダル用
let sellModalBacteriaId = null;

// 配置モーダル用（菌選択後に表示）
let placeModalBacteriaId = null;

// === ヘルパー ===

/** dishのdishTypeオブジェクトを取得 */
function getDishType(dish) {
  return dishTypeMap[dish.dishTypeId] || dishTypeMap["dish_normal"] || null;
}

/** dishの実効環境を取得 */
function getDishEnv(dish) {
  return getDishEnvironment(dish, getDishType(dish));
}

/** 数値をk/M/T表記にフォーマット */
function formatNumber(n) {
  if (n >= 1e12) return (n / 1e12).toFixed(1) + "T";
  if (n >= 1e9)  return (n / 1e9).toFixed(1) + "B";
  if (n >= 1e6)  return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e4)  return (n / 1e3).toFixed(1) + "k";
  return n.toLocaleString();
}

/** 増殖速度の表示フォーマット（小数第2位まで） */
function formatGrowthRate(gps) {
  if (gps >= 1e6) return formatNumber(Math.floor(gps));
  if (gps >= 100) return Math.floor(gps).toLocaleString();
  if (gps >= 1)   return gps.toFixed(1);
  return gps.toFixed(2);
}

/**
 * 環境バッジHTMLを生成（ラベル + インラインSVGアイコン構成）
 * アイコン部分のみ matchDist に応じた色を適用する
 * @param {string} type - "temperature" | "ph"
 * @param {string} value - 環境値
 * @param {number|null} matchDist - 菌の適性との距離（0=緑, 1=白, 2=赤）。nullは色なし
 */
function renderEnvBadge(type, value, matchDist = null, bacteriaColor = null) {
  const label = ENV_LABELS[type][value] || value;
  const iconSvg = ENV_ICON_SVGS[type]?.[value] || "";
  let wrapClass = "env-badge-wrap";
  let styleAttr = "";
  if (matchDist === 0 && bacteriaColor) {
    wrapClass += " env-match-optimal";
    styleAttr = ` style="--badge-color:${bacteriaColor}"`;
  } else if (matchDist === 2) {
    wrapClass += " env-match-red";
  }
  return `<div class="${wrapClass}"${styleAttr}><span class="env-badge-label">${label}</span><span class="env-badge-icon">${iconSvg}</span></div>`;
}

/** petriRenderer の seededRandom と同じアルゴリズム（形状を決定論的に取得するため） */
function _dishSeededRandom(seed) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  }
  return function () {
    h = (h * 1664525 + 1013904223) | 0;
    return ((h >>> 0) / 4294967296);
  };
}

/** bacteriaId から形状を取得（renderer と同じロジック: "circle" | "diamond"） */
function _getBacteriaShape(bacteriaId) {
  if (!bacteriaId) return "circle";
  const rng = _dishSeededRandom(bacteriaId + "_shape");
  return rng() < 0.5 ? "circle" : "diamond";
}

/**
 * 菌のミニ表示SVGを生成（グリッド上に円形配置 + アンチエイリアス + CSS点滅）
 * - 硬い円内: 中心=濃(0.9) → 外縁=淡(0.5) のグラデーション
 * - アンチエイリアス帯: 外縁の外側に淡いドット(0.2→0)を配置して輪郭を丸く見せる
 * @param {string} color - 菌の色
 * @param {"bacteria-mini-dish"|"quest-card-dot"|"modal-bacteria-dot"} containerClass
 * @param {string} bacteriaId - 形状・アニメーション遅延の決定論的シード
 */
function renderBacteriaMiniDish(color, containerClass = "bacteria-mini-dish", bacteriaId = "") {
  const sizeMap = {
    //                               svgW  gridN  padding  aaBand（アンチエイリアス帯の幅）
    "bacteria-mini-dish": { svgW: 36, gridN: 7, padding: 2, aaBand: 0.7 },
    "quest-card-dot":     { svgW: 20, gridN: 3, padding: 1, aaBand: 0.6 },
    "modal-bacteria-dot": { svgW: 28, gridN: 5, padding: 2, aaBand: 0.6 },
  };
  const { svgW, gridN, padding, aaBand } = sizeMap[containerClass] ?? sizeMap["bacteria-mini-dish"];

  const cellSize   = (svgW - 2 * padding) / gridN;
  const dotSize    = cellSize * 0.72;
  const center     = (gridN - 1) / 2;
  const hardRadius = (gridN - 1) / 2;       // 実円半径
  const softRadius = hardRadius + aaBand;   // アンチエイリアス外縁

  const shape = _getBacteriaShape(bacteriaId);
  const rng   = _dishSeededRandom(bacteriaId || "default");

  let dots = "";
  for (let row = 0; row < gridN; row++) {
    for (let col = 0; col < gridN; col++) {
      const dist = Math.sqrt((col - center) ** 2 + (row - center) ** 2);
      if (dist > softRadius) continue;

      let fillOp;
      if (dist <= hardRadius) {
        // 実円内: 中心(0.9) → 外縁(0.5) グラデーション
        fillOp = 0.9 - (dist / Math.max(hardRadius, 1)) * 0.4;
      } else {
        // アンチエイリアス帯: 外縁に向かって 0.2 → 0 でフェード
        fillOp = (softRadius - dist) / aaBand * 0.2;
      }

      const delay = (rng() * 2.5).toFixed(2);
      const x = padding + col * cellSize + (cellSize - dotSize) / 2;
      const y = padding + row * cellSize + (cellSize - dotSize) / 2;

      if (shape === "circle") {
        const r  = (dotSize / 2).toFixed(1);
        const cx = (x + dotSize / 2).toFixed(1);
        const cy = (y + dotSize / 2).toFixed(1);
        dots += `<circle class="bacteria-dot" cx="${cx}" cy="${cy}" r="${r}" fill="${color}" fill-opacity="${fillOp.toFixed(2)}" style="animation-delay:${delay}s"/>`;
      } else {
        // diamond: 菱型（45°回転の正方形）
        const h = dotSize / 2;
        dots += `<polygon class="bacteria-dot" points="${(x+h).toFixed(1)},${y.toFixed(1)} ${(x+dotSize).toFixed(1)},${(y+h).toFixed(1)} ${(x+h).toFixed(1)},${(y+dotSize).toFixed(1)} ${x.toFixed(1)},${(y+h).toFixed(1)}" fill="${color}" fill-opacity="${fillOp.toFixed(2)}" style="animation-delay:${delay}s"/>`;
      }
    }
  }

  return `
    <div class="${containerClass}">
      <svg width="${svgW}" height="${svgW}" viewBox="0 0 ${svgW} ${svgW}">
        ${dots}
      </svg>
    </div>
  `;
}

/** 菌のステータス行HTML */
function renderStatLine(bacteria) {
  const ratings = getBacteriaRatings(bacteria);
  return `増殖 <span class="stat-val">${ratings.growth}</span>　適応 <span class="stat-val">${ratings.adaptability}</span>　生命 <span class="stat-val">${ratings.vitality}</span>　単価 <span class="stat-val">${ratings.productivity}</span>`;
}

/** 環境を「中温・中性」形式の文字列にする */
function formatEnv(env) {
  const t = ENV_LABELS.temperature[env.temperature] || env.temperature;
  const p = ENV_LABELS.ph[env.ph] || env.ph;
  return `${t}・${p}`;
}

// === 初期化 ===
async function init() {
  const [bacRes, dtRes, bcRes] = await Promise.all([
    fetch("./data/bacteria.json"),
    fetch("./data/dishTypes.json"),
    fetch("./data/balanceConfig.json"),
  ]);
  bacteriaList = await bacRes.json();
  bacteriaMap = Object.fromEntries(bacteriaList.map(b => [b.id, b]));
  dishTypeList = await dtRes.json();
  dishTypeMap = Object.fromEntries(dishTypeList.map(dt => [dt.id, dt]));

  const balanceConfig = await bcRes.json();
  setBalanceConfig(balanceConfig);

  // デバッグコンソール登録
  window.debugBalance = () => debugBalance(bacteriaList, state);
  window.debugAddExp = (n = 100) => {
    const result = addExp(state, n);
    updateHeader();
    if (result.levelsGained.length > 0) showLevelUpModal(result.levelsGained);
    saveGame(state);
  };

  const saved = loadGame();
  if (saved) {
    state = saved;
  } else {
    state = createInitialState();
    const initialBacteria = bacteriaList.filter(b => b.unlockCondition === "initial");
    for (const b of initialBacteria) {
      addToStock(state, b.id, 10);
    }
  }

  const getBacteria = (id) => bacteriaMap[id];
  gameLoop = new GameLoop(state, getBacteria, onTick, getDishEnv, bacteriaList);
  gameLoop.applyOfflineProgress();

  // 保存済み背景色を復元
  applyBgColor(getActiveColorId());

  buildDishSlides();
  renderDishIndicator();
  setupSwipe();
  setupNavigation();
  setupShopTabs();
  setupActionModals();
  updateHeader();

  gameLoop.start();

  setInterval(() => saveGame(state), AUTO_SAVE_INTERVAL);
  window.addEventListener("beforeunload", () => saveGame(state));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveGame(state);
  });
}

// === GameLoop コールバック ===
function onTick() {
  updateHeader();
  if (currentPanel === "lab") {
    updateCurrentSlide();
  }
  if (questModalOpen) renderQuestModal();
  const dish = state.petriDishes[selectedDishIndex];
  if (dish && renderer) {
    const b = dish.bacteriaId ? bacteriaMap[dish.bacteriaId] : null;
    renderer.update(dish, b, getPetriDishCapacity(state));
  }
}

// === ヘッダー ===
function updateHeader() {
  // Gold表示
  const moneyEl = document.getElementById("moneyDisplay");
  if (moneyEl) moneyEl.textContent = `${formatNumber(Math.floor(state.player.money))} G`;

  // LV表示
  const levelEl = document.getElementById("levelDisplay");
  const expBarEl = document.getElementById("expBar");
  if (levelEl && expBarEl) {
    const level = state.player.labLevel || 1;
    const exp = state.player.exp || 0;
    const currentLevelExp = getTotalExpForLevel(level);
    const nextLevelExp = getExpToNextLevel(level);
    const progress = exp - currentLevelExp;
    const pct = nextLevelExp > 0 ? Math.min(100, (progress / nextLevelExp) * 100) : 100;
    levelEl.textContent = level;
    expBarEl.style.width = `${pct}%`;
  }
}

// === 下部ナビゲーション ===
function setupNavigation() {
  document.querySelectorAll(".bottom-nav-btn").forEach(btn => {
    btn.addEventListener("click", () => switchPanel(btn.dataset.panel));
  });
}

function switchPanel(panel) {
  currentPanel = panel;
  audioManager.playBgm("lab"); // 音声ファイル配置後に画面ごとのBGMを切り替える

  document.querySelectorAll(".bottom-nav-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.panel === panel);
  });

  document.getElementById("labPage").classList.toggle("page--active", panel === "lab");
  document.getElementById("labPage").classList.toggle("page--hidden", panel !== "lab");

  document.getElementById("storagePage").classList.toggle("page--active", panel === "storage");
  document.getElementById("storagePage").classList.toggle("page--hidden", panel !== "storage");

  document.getElementById("shopPage").classList.toggle("page--active", panel === "shop");
  document.getElementById("shopPage").classList.toggle("page--hidden", panel !== "shop");

  if (panel === "lab") {
    buildDishSlides();
    renderDishIndicator();
  } else if (panel === "storage") {
    renderStockTab();
  } else if (panel === "shop") {
    renderShopPanel();
  }
}


function setupShopTabs() {
  document.querySelectorAll("[data-shop-tab]").forEach(tab => {
    tab.addEventListener("click", () => {
      currentShopTab = tab.dataset.shopTab;
      document.querySelectorAll("[data-shop-tab]").forEach(t => {
        t.classList.toggle("storage-tab--active", t === tab);
      });
      renderShopPanel();
    });
  });
}

// === 検体室: 保管庫タブ ===
function renderStockTab() {
  const container = document.getElementById("storageStockContent");
  const entries = Object.entries(state.stock).filter(([, count]) => count > 0);

  if (entries.length === 0) {
    container.innerHTML = `<div class="stock-empty">ストックが空です。<br>シャーレから採取しましょう。</div>`;
    return;
  }

  container.innerHTML = entries.map(([id, count]) => {
    const b = bacteriaMap[id];
    if (!b) return "";
    const env = b.environment || {};
    const canSell = Math.max(0, count - 10) > 0;
    return `
      <div class="stock-card">
        ${renderBacteriaMiniDish(b.color, "bacteria-mini-dish", id)}
        <div class="stock-card-info">
          <div class="stock-card-name-row">
            <span class="stock-card-name">${b.name}</span>
            <span class="stock-card-count">${formatNumber(Math.floor(count))} 個</span>
          </div>
          <div class="stock-card-stats">${renderStatLine(b)}</div>
          <div class="stock-card-env">
            最適
            ${renderEnvBadge("ph", env.ph || "neutral")}
            ${renderEnvBadge("temperature", env.temperature || "medium")}
          </div>
        </div>
        <button class="stock-card-sell-btn" data-sell="${id}" ${canSell ? "" : "disabled"}>売却</button>
      </div>
    `;
  }).join("");

  container.querySelectorAll("[data-sell]").forEach(btn => {
    btn.addEventListener("click", () => openSellModal(btn.dataset.sell));
  });
}

// === モーダル: 依頼 ===
function openQuestModal() {
  questModalOpen = true;
  document.getElementById("questModal").classList.add("visible");
  renderQuestModal();
}

function closeQuestModal() {
  questModalOpen = false;
  document.getElementById("questModal").classList.remove("visible");
}

function renderQuestModal() {
  const container = document.getElementById("questModalContent");
  if (!container) return;

  const level = state.player.labLevel || 1;
  const exp = state.player.exp || 0;
  const currentLevelExp = getTotalExpForLevel(level);
  const nextLevelExp = getExpToNextLevel(level);
  const progress = exp - currentLevelExp;
  const pct = nextLevelExp > 0 ? Math.min(100, (progress / nextLevelExp) * 100) : 100;

  const quests = state.activeQuests || [];
  const now = Date.now();

  const nextMilestone = getMilestoneReward(level + 1);
  const nextRewardText = nextMilestone ? nextMilestone.label : "ランダム報酬（2択）";

  // 依頼リスト（縦積み）
  let questRows = "";
  for (let i = 0; i < QUEST_GRID_SLOTS; i++) {
    const q = quests[i] || null;
    if (q) {
      const remaining = getQuestRemainingTime(q, now);
      const minutes = Math.floor(remaining / 60000);
      const seconds = Math.floor((remaining % 60000) / 1000);
      const timeStr = `${minutes}:${String(seconds).padStart(2, "0")}`;
      const stock = state.stock[q.bacteriaId] || 0;
      const available = Math.max(0, stock - 10);
      const canComplete = available >= q.requiredAmount;
      const bColor = bacteriaMap[q.bacteriaId]?.color || "#fff";
      questRows += `
        <div class="quest-list-item">
          <div class="quest-list-item-left">
            ${renderBacteriaMiniDish(bColor, "quest-card-dot", q.bacteriaId)}
            <div class="quest-list-item-info">
              <div class="quest-list-item-title">${q.bacteriaName}の納品</div>
              <div class="quest-list-item-sub">${formatNumber(q.requiredAmount)}個 ／ 報酬 ${formatNumber(q.reward)}EXP ／ 残り ${timeStr}</div>
            </div>
          </div>
          <button class="quest-list-deliver-btn" data-complete-quest="${q.id}" ${canComplete ? "" : "disabled"}>納品</button>
        </div>
      `;
    } else {
      const roundMs = getRoundRemainingTime(state, now);
      let emptyTimerStr = "--:--";
      if (roundMs > 0) {
        const em = Math.floor(roundMs / 60000);
        const es = Math.floor((roundMs % 60000) / 1000);
        emptyTimerStr = `${em}:${String(es).padStart(2, "0")}`;
      }
      questRows += `
        <div class="quest-list-item quest-list-item--empty">
          <span class="quest-list-empty-label">依頼なし</span>
          <span class="quest-list-empty-timer">次の依頼まで ${emptyTimerStr}</span>
        </div>
      `;
    }
  }

  container.innerHTML = `
    <div class="quest-lv-section">
      <div class="quest-lv-row">
        <span class="quest-lv-label">現在の LV</span>
        <span class="quest-lv-value">${level}</span>
      </div>
      <div class="quest-lv-bar-wrap">
        <div class="quest-lv-bar" style="width:${pct}%"></div>
      </div>
      <div class="quest-lv-next">次のレベルまで ${formatNumber(Math.max(0, nextLevelExp - progress))}</div>
      <div class="quest-lv-next-reward">Lv${level + 1} 報酬: ${nextRewardText}</div>
    </div>
    <div class="quest-list">
      ${questRows}
    </div>
  `;

  container.querySelectorAll("[data-complete-quest]").forEach(btn => {
    btn.addEventListener("click", () => {
      const questId = btn.dataset.completeQuest;
      const quest = state.activeQuests.find(q => q.id === questId);
      if (!quest) return;
      const result = completeQuest(state, quest);
      if (result.success) {
        audioManager.playSe("deliver");
        saveGame(state);
        updateHeader();
        renderQuestModal();
        if (result.levelsGained && result.levelsGained.length > 0) {
          closeQuestModal();
          showLevelUpModal(result.levelsGained);
        }
      }
    });
  });
}

// === ショップ ===
function renderShopPanel() {
  const container = document.getElementById("shopContent");
  let html = "";

  if (currentShopTab === "upgrade") {
    // --- アップグレードタブ: 設備強化 + シャーレ種類の解放 ---
    const upgrades = getAllUpgradeInfo(state);
    // 解禁済みと未解禁に分けて、未解禁は解禁レベル順に並べる
    const unlockedUpgrades = upgrades.filter(u => u.id !== "microscope" && !u.locked);
    const lockedUpgrades = upgrades
      .filter(u => u.id !== "microscope" && u.locked)
      .sort((a, b) => a.unlockLevel - b.unlockLevel);
    html += `<div class="shop-section-title">設備強化</div>`;
    for (const u of [...unlockedUpgrades, ...lockedUpgrades]) {
      if (u.locked) {
        html += `
          <div class="shop-card shop-card--locked">
            <div class="shop-card-info">
              <div class="shop-card-name-row">
                <span class="shop-card-name">${u.name}</span>
              </div>
              <div class="shop-card-desc">${u.description}</div>
            </div>
            <span class="shop-card-lock-label">Lv ${u.unlockLevel} で解禁</span>
          </div>`;
      } else if (u.isMaxed) {
        html += `
          <div class="shop-card">
            <div class="shop-card-info">
              <div class="shop-card-name-row">
                <span class="shop-card-name">${u.name}</span>
                <span class="shop-card-level">RANK ${u.currentLevel}</span>
                <span class="shop-card-maxed">MAX</span>
              </div>
              <div class="shop-card-desc">${u.description}</div>
            </div>
          </div>`;
      } else {
        html += `
          <div class="shop-card">
            <div class="shop-card-info">
              <div class="shop-card-name-row">
                <span class="shop-card-name">${u.name}</span>
                <span class="shop-card-level">RANK ${u.currentLevel}</span>
              </div>
              <div class="shop-card-desc">${u.description}</div>
            </div>
            <div class="shop-card-right">
              <span class="shop-card-price">${formatNumber(u.price)} G</span>
              <button class="shop-card-buy-btn" data-upgrade="${u.id}" ${u.canBuy ? "" : "disabled"}>購入</button>
            </div>
          </div>`;
      }
    }

    // シャーレ種類の解放
    const unlocked = state.unlockedDishTypes || [];
    const labLevel = state.player?.labLevel || 1;
    let dishTypeSection = "";
    for (const dt of dishTypeList) {
      if (dt.goldCost <= 0) continue;
      const isUnlocked = unlocked.includes(dt.id);
      const isDishLocked = (dt.unlockLevel || 1) > labLevel;
      if (isUnlocked) {
        dishTypeSection += `
          <div class="shop-card">
            <div class="shop-card-info">
              <div class="shop-card-name-row">
                <span class="shop-card-name">${dt.name}</span>
                <span class="shop-card-maxed">解放済み</span>
              </div>
              <div class="shop-card-desc">${dt.description}</div>
            </div>
          </div>`;
      } else if (isDishLocked) {
        dishTypeSection += `
          <div class="shop-card shop-card--locked">
            <div class="shop-card-info">
              <div class="shop-card-name-row">
                <span class="shop-card-name">${dt.name}</span>
              </div>
              <div class="shop-card-desc">${dt.description}</div>
            </div>
            <span class="shop-card-lock-label">Lv ${dt.unlockLevel} で解禁</span>
          </div>`;
      } else {
        const canUnlock = state.player.money >= dt.goldCost;
        dishTypeSection += `
          <div class="shop-card">
            <div class="shop-card-info">
              <div class="shop-card-name-row">
                <span class="shop-card-name">${dt.name}</span>
              </div>
              <div class="shop-card-desc">${dt.description}</div>
            </div>
            <div class="shop-card-right">
              <span class="shop-card-price">${formatNumber(dt.goldCost)} G</span>
              <button class="shop-card-buy-btn" data-unlock-dish-type="${dt.id}" ${canUnlock ? "" : "disabled"}>解放</button>
            </div>
          </div>`;
      }
    }
    if (dishTypeSection) {
      html += `<div class="shop-section-title">シャーレ種類の解放</div>${dishTypeSection}`;
    }

  } else if (currentShopTab === "bacteria") {
    // --- 菌タブ: 菌の購入 ---
    const allBacteria = getAvailableBacteria(bacteriaList, state);
    // 解禁済みを先、未解禁は解禁レベル順に並べる
    const unlockedBacteria = allBacteria.filter(b => !b.locked);
    const lockedBacteria = allBacteria
      .filter(b => b.locked)
      .sort((a, b) => (a.unlockLevel || 1) - (b.unlockLevel || 1));
    const available = [...unlockedBacteria, ...lockedBacteria];
    if (available.length === 0) {
      html += `<div class="stock-empty">購入可能な菌はありません。</div>`;
    } else {
      html += `<div class="shop-section-title">菌の購入</div>`;
      for (const b of available) {
        if (b.locked) {
          html += `
          <div class="shop-card shop-card--locked">
            ${renderBacteriaMiniDish(b.color, "bacteria-mini-dish", b.id)}
            <span class="shop-card-lock-label">Lv ${b.unlockLevel} で解禁</span>
          </div>`;
        } else {
          const ratings = getBacteriaRatings(b);
          html += `
          <div class="shop-card">
            ${renderBacteriaMiniDish(b.color, "bacteria-mini-dish", b.id)}
            <div class="shop-card-info" style="margin-left:12px">
              <div class="shop-card-name-row">
                <span class="shop-card-name">${b.name}</span>
                <span class="shop-card-level">${b.rarity}</span>
              </div>
              <div class="shop-card-desc">10個体 | 増殖 ${ratings.growth} 適応 ${ratings.adaptability} 単価 ${ratings.productivity}</div>
            </div>
            <div class="shop-card-right">
              <span class="shop-card-price">${formatNumber(b.price)} G</span>
              <button class="shop-card-buy-btn" data-buy-bacteria="${b.id}" ${b.canBuy ? "" : "disabled"}>購入</button>
            </div>
          </div>`;
        }
      }
    }

  } else if (currentShopTab === "custom") {
    // --- カスタマイズタブ: 背景色変更 ---
    const ownedColors = getOwnedColors();
    const activeColorId = getActiveColorId();
    html += `<div class="shop-section-title">背景色変更</div>`;
    for (const color of BG_COLORS) {
      const isOwned = ownedColors.includes(color.id);
      const isActive = activeColorId === color.id;
      if (isOwned) {
        html += `
          <div class="shop-card" data-set-color="${color.id}" style="cursor:pointer">
            <div class="color-swatch" style="background:${color.swatchColor}"></div>
            <div class="shop-card-info" style="margin-left:12px">
              <div class="shop-card-name-row">
                <span class="shop-card-name">${color.name}</span>
                ${color.price === 0 ? `<span class="shop-card-level">デフォルト</span>` : ""}
              </div>
              <div class="shop-card-desc">${color.desc}</div>
            </div>
            <button class="shop-radio-btn ${isActive ? "shop-radio-btn--active" : ""}" tabindex="-1">
              ${isActive ? "◉" : "○"}
            </button>
          </div>`;
      } else {
        const canBuy = state.player.money >= color.price;
        html += `
          <div class="shop-card">
            <div class="color-swatch" style="background:${color.swatchColor}"></div>
            <div class="shop-card-info" style="margin-left:12px">
              <div class="shop-card-name-row">
                <span class="shop-card-name">${color.name}</span>
              </div>
              <div class="shop-card-desc">${color.desc}</div>
            </div>
            <div class="shop-card-right">
              <span class="shop-card-price">${formatNumber(color.price)} G</span>
              <button class="shop-card-buy-btn" data-buy-color="${color.id}" ${canBuy ? "" : "disabled"}>購入</button>
            </div>
          </div>`;
      }
    }
  }

  container.innerHTML = html;

  // イベントバインド（表示中のタブに応じて適切なものだけ有効）
  container.querySelectorAll("[data-upgrade]").forEach(btn => {
    btn.addEventListener("click", () => {
      const result = buyUpgrade(state, btn.dataset.upgrade);
      if (result.success) {
        audioManager.playSe("buy");
        saveGame(state);
        updateHeader();
        renderShopPanel();
        buildDishSlides();
        renderDishIndicator();
      }
    });
  });

  container.querySelectorAll("[data-unlock-dish-type]").forEach(btn => {
    btn.addEventListener("click", () => {
      const dtId = btn.dataset.unlockDishType;
      const dt = dishTypeMap[dtId];
      if (dt && unlockDishType(state, dt)) {
        saveGame(state);
        updateHeader();
        renderShopPanel();
      }
    });
  });

  container.querySelectorAll("[data-buy-bacteria]").forEach(btn => {
    btn.addEventListener("click", () => {
      const b = bacteriaMap[btn.dataset.buyBacteria];
      const result = buyBacteria(state, b);
      if (result.success) {
        audioManager.playSe("buy");
        saveGame(state);
        updateHeader();
        renderShopPanel();
        if (currentPanel === "storage") renderStockTab();
      }
    });
  });

  container.querySelectorAll("[data-buy-color]").forEach(btn => {
    btn.addEventListener("click", () => {
      const colorId = btn.dataset.buyColor;
      const color = BG_COLORS.find(c => c.id === colorId);
      if (!color || state.player.money < color.price) return;
      state.player.money -= color.price;
      const owned = getOwnedColors();
      owned.push(colorId);
      saveOwnedColors(owned);
      saveGame(state);
      updateHeader();
      renderShopPanel();
    });
  });

  container.querySelectorAll("[data-set-color]").forEach(btn => {
    btn.addEventListener("click", () => {
      const colorId = btn.dataset.setColor;
      saveActiveColorId(colorId);
      applyBgColor(colorId);
      renderShopPanel();
    });
  });
}

// === シャーレスワイパー ===
function buildDishSlides() {
  const track = document.getElementById("dishSwiperTrack");
  track.innerHTML = "";

  const maxSlots = state.upgrades.petriDishSlots;
  for (let i = 0; i < MAX_DISH_SLIDES; i++) {
    const slide = document.createElement("div");
    slide.className = "dish-slide";
    slide.dataset.index = i;

    if (i < maxSlots) {
      renderSlideContent(slide, i);
    } else {
      slide.classList.add("locked");
      slide.innerHTML = `<span>🔒 ショップでシャーレを追加</span>`;
    }
    track.appendChild(slide);
  }

  updateSwiperPosition(false);
  setupRendererForSlide(selectedDishIndex);
}

function renderSlideContent(slide, index) {
  const dish = state.petriDishes[index];
  if (!dish) {
    slide.innerHTML = `<div class="dish-empty"><div class="dish-empty-label">シャーレが見つかりません</div></div>`;
    return;
  }

  const dt = getDishType(dish);
  const dishEnv = getDishEnv(dish);
  const isFixed = dt ? dt.isFixed : true;
  const typeName = dt ? dt.name : "不明";
  const maxSlots = state.upgrades.petriDishSlots;

  if (!dish.bacteriaId) {
    slide.innerHTML = `
      <div class="dish-nav">
        <button class="dish-nav-btn" data-nav="prev" ${index === 0 ? "disabled" : ""}>◀</button>
        <div class="dish-canvas-wrapper">
          <div class="dish-glass">
            <canvas class="dish-canvas" data-dish="${index}" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}"></canvas>
          </div>
        </div>
        <button class="dish-nav-btn" data-nav="next" ${index >= maxSlots - 1 ? "disabled" : ""}>▶</button>
      </div>
      <div class="dish-empty">
        <div class="dish-type-label">${typeName}</div>
        <div class="dish-env-readonly">${formatEnv(dishEnv)}</div>
        <div class="dish-empty-label" style="margin-top:8px">空のシャーレ</div>
        <p style="font-size:0.8rem;color:var(--text-muted);margin-bottom:12px">菌を配置して培養を始めましょう</p>
      </div>
      <div class="dish-actions">
        <button class="btn btn--primary" data-action="place" data-dish="${index}">菌を配置</button>
        <button class="btn" data-action="change-type" data-dish="${index}">タイプ変更</button>
      </div>
    `;
    bindNavButtons(slide, index);
    slide.querySelector("[data-action='place']").addEventListener("click", () => {
      selectedDishIndex = index;
      openBacteriaModal();
    });
    slide.querySelector("[data-action='change-type']").addEventListener("click", () => {
      selectedDishIndex = index;
      openDishTypeModal();
    });
    return;
  }

  const baseBacteria = bacteriaMap[dish.bacteriaId];
  const harvestLevel = state.upgrades.harvestAmount || 1;
  const harvestAmount = getHarvestAmountsTable()[Math.min(harvestLevel - 1, getHarvestAmountsTable().length - 1)];
  const autoOn = state.upgrades.autoHarvest >= 1 && (state.autoHarvestEnabled !== false);
  const autoOwned = state.upgrades.autoHarvest >= 1;

  const dishEnvPh = dishEnv.ph || "neutral";
  const dishEnvTemp = dishEnv.temperature || "medium";
  const capacity = getPetriDishCapacity(state);
  const fillPct = Math.min(100, (dish.count / capacity) * 100);
  const ratings = getBacteriaRatings(baseBacteria);
  const stockCount = state.stock[dish.bacteriaId] || 0;
  const phDist = getEnvDistance("ph", baseBacteria.environment?.ph || "neutral", dishEnvPh);
  const tempDist = getEnvDistance("temperature", baseBacteria.environment?.temperature || "medium", dishEnvTemp);
  const bacteriaColor = baseBacteria.color || "rgba(255,255,255,0.5)";
  const vitality0 = baseBacteria.stats?.vitality ?? 50;
  const initialOverlayOpacity = (() => {
    const eq = calcEquilibriumPoint(vitality0, capacity);
    return eq > 0 ? Math.min(1, dish.count / eq) : 0;
  })();

  slide.innerHTML = `
    <div class="dish-header-info">
      <div class="dish-bacteria-name">${baseBacteria?.name || "不明"}</div>
      <div class="dish-bacteria-stats">増殖 <span class="stat-val">${ratings.growth}</span>　適応 <span class="stat-val">${ratings.adaptability}</span>　生命 <span class="stat-val">${ratings.vitality}</span>　単価 <span class="stat-val">${ratings.productivity}</span></div>
    </div>

    <div class="dish-nav">
      <button class="dish-nav-btn" data-nav="prev" ${index === 0 ? "disabled" : ""}>◀</button>
      <div class="dish-canvas-wrapper">
        <div class="dish-glass">
          <canvas class="dish-canvas" data-dish="${index}" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}"></canvas>
        </div>
      </div>
      <button class="dish-nav-btn" data-nav="next" ${index >= maxSlots - 1 ? "disabled" : ""}>▶</button>
    </div>

    <div class="dish-status-area">
      <div class="dish-status-left">
        <div class="dish-env-label">現在の環境</div>
        <div class="dish-env-badges" data-env-badges-dish="${index}">
          ${renderEnvBadge("ph", dishEnvPh, phDist, bacteriaColor)}
          ${renderEnvBadge("temperature", dishEnvTemp, tempDist, bacteriaColor)}
        </div>
      </div>
      <div class="dish-status-right">
        <div class="dish-capacity" data-cap-dish="${index}">シャーレ上限：${formatNumber(capacity)}</div>
        <div class="dish-count-row">
          <button class="dish-equilibrium-warn" data-warn-dish="${index}" style="display:none" aria-label="均衡点到達">⚠️</button>
          <div class="dish-count" data-count-dish="${index}">${formatNumber(Math.floor(dish.count))}<span class="dish-count-unit">個</span></div>
        </div>
        <div class="dish-progress-bar" style="background:color-mix(in srgb, ${bacteriaColor} 20%, transparent)">
          <div class="dish-progress-fill" data-progress-dish="${index}" style="width:${fillPct}%">
            <div class="dish-progress-overlay" data-overlay-dish="${index}" style="background:${bacteriaColor}; opacity:${initialOverlayOpacity};"></div>
          </div>
        </div>
        <div class="dish-count-sub">
          <span class="dish-efficiency" data-eff-dish="${index}">増殖効率<strong>—%</strong></span>
          <span class="dish-growth-rate" data-rate-dish="${index}">—</span>
        </div>
      </div>
    </div>

    ${!isFixed ? `<div class="dish-env-controls" data-env-dish="${index}"></div>` : ""}

    <div class="dish-button-row">
      <div class="dish-button-col">
        <div class="dish-stock-bar">
          <span class="dish-stock-label">ストック</span>
          <span class="dish-stock-num" data-stock-dish="${index}">${formatNumber(Math.floor(stockCount))}</span>
          <span class="dish-stock-unit">個</span>
        </div>
        <button class="btn--pill btn--pill-sell" data-action="sell" data-dish="${index}">
          <img class="pill-icon-img" src="assets/Icons/money.svg" alt="" width="16" height="16">
          <span class="pill-text">売却</span>
        </button>
        <button class="btn--pill" data-action="change" data-dish="${index}">
          <img class="pill-icon-img" src="assets/Icons/exchange.svg" alt="" width="16" height="16">
          <span class="pill-text">菌の入れ替え</span>
        </button>
        ${autoOwned ? `
          <button class="btn--pill ${autoOn ? "active" : ""}" data-action="toggle-auto" data-dish="${index}">
            <img class="pill-icon-img" src="assets/Icons/check.svg" alt="" width="16" height="16">
            <span class="pill-text">${autoOn ? "自動回収ON" : "自動回収OFF"}</span>
          </button>
        ` : `
          <div class="btn--pill" aria-hidden="true" style="visibility:hidden;pointer-events:none">
            <img class="pill-icon-img" src="assets/Icons/check.svg" alt="" width="16" height="16">
            <span class="pill-text">自動回収OFF</span>
          </div>
        `}
      </div>
      <button class="btn--harvest-lg" data-action="harvest" data-dish="${index}">
        <span class="harvest-main">
          <img class="harvest-icon-img" src="assets/Icons/spoit.svg" alt="" width="22" height="22">
          <span class="harvest-label">採取</span>
        </span>
        <span class="harvest-level-badge">Lv.${harvestLevel}</span>
        <span class="harvest-hint">長押しで高速採取</span>
      </button>
    </div>
  `;

  bindNavButtons(slide, index);

  if (!isFixed) {
    renderInlineEnvControls(slide.querySelector(`[data-env-dish="${index}"]`), dish);
  }

  updateSlideInfo(index);

  const sellBtn = slide.querySelector("[data-action='sell']");
  if (sellBtn) {
    sellBtn.addEventListener("click", () => {
      const bacteriaId = state.petriDishes[index]?.bacteriaId;
      if (bacteriaId) openSellModal(bacteriaId);
    });
  }

  slide.querySelector("[data-action='change']").addEventListener("click", () => {
    selectedDishIndex = index;
    openBacteriaModal();
  });

  const autoToggleBtn = slide.querySelector("[data-action='toggle-auto']");
  if (autoToggleBtn) {
    autoToggleBtn.addEventListener("click", () => {
      audioManager.playSe("toggle");
      state.autoHarvestEnabled = !state.autoHarvestEnabled;
      const newOn = state.autoHarvestEnabled;
      autoToggleBtn.classList.toggle("active", newOn);
      const pillText = autoToggleBtn.querySelector(".pill-text");
      if (pillText) pillText.textContent = newOn ? "自動回収ON" : "自動回収OFF";
      saveGame(state);
    });
  }

  const harvestBtn = slide.querySelector("[data-action='harvest']");
  if (harvestBtn) {
    harvestBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); audioManager.playSe("harvest"); startLongPress(index, e); });
    harvestBtn.addEventListener("pointerup",   (e) => { endLongPress(index, e); });
    harvestBtn.addEventListener("pointerleave", () => { cancelLongPress(); });
    harvestBtn.addEventListener("pointercancel", () => { cancelLongPress(); });
    // aspect-ratio:1 + align-self:stretch のブラウザ解釈ずれを補正
    requestAnimationFrame(() => {
      const h = harvestBtn.offsetHeight;
      if (h > 0) harvestBtn.style.width = h + "px";
    });
  }
}

/** 矢印ナビボタンにイベントをバインド */
function bindNavButtons(slide, index) {
  const prevBtn = slide.querySelector("[data-nav='prev']");
  const nextBtn = slide.querySelector("[data-nav='next']");
  const maxSlots = state.upgrades.petriDishSlots;

  if (prevBtn) {
    prevBtn.addEventListener("click", () => {
      if (selectedDishIndex > 0) {
        selectedDishIndex--;
        updateSwiperPosition(true);
        updateDishIndicator();
        setupRendererForSlide(selectedDishIndex);
      }
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      if (selectedDishIndex < maxSlots - 1) {
        selectedDishIndex++;
        updateSwiperPosition(true);
        updateDishIndicator();
        setupRendererForSlide(selectedDishIndex);
      }
    });
  }
}

function rebuildSlide(index) {
  const track = document.getElementById("dishSwiperTrack");
  const slide = track.children[index];
  if (!slide) return;

  const maxSlots = state.upgrades.petriDishSlots;
  slide.className = "dish-slide";

  if (index < maxSlots) {
    renderSlideContent(slide, index);
  } else {
    slide.classList.add("locked");
    slide.innerHTML = `<span>🔒 ショップでシャーレを追加</span>`;
  }

  if (index === selectedDishIndex) {
    setupRendererForSlide(index);
  }
}

function updateCurrentSlide() {
  updateSlideInfo(selectedDishIndex);
}

function updateSlideInfo(index) {
  const dish = state.petriDishes[index];
  if (!dish || !dish.bacteriaId) return;

  const baseBacteria = bacteriaMap[dish.bacteriaId];
  if (!baseBacteria) return;

  const bacteria = getBoostedBacteria(baseBacteria, state);
  const dishEnv = getDishEnv(dish);
  const envBonus = getEnvironmentBonus(state);
  const mediumMultiplier = getMediumQualityMultiplier(state);
  const capacity = getPetriDishCapacity(state);

  const countEl = document.querySelector(`[data-count-dish="${index}"]`);
  const rateEl = document.querySelector(`[data-rate-dish="${index}"]`);
  const progressEl = document.querySelector(`[data-progress-dish="${index}"]`);
  const effEl = document.querySelector(`[data-eff-dish="${index}"]`);
  const stockEl = document.querySelector(`[data-stock-dish="${index}"]`);
  const envBadgesEl = document.querySelector(`[data-env-badges-dish="${index}"]`);
  const overlayEl = document.querySelector(`[data-overlay-dish="${index}"]`);
  const warnEl = document.querySelector(`[data-warn-dish="${index}"]`);

  if (countEl) {
    countEl.innerHTML = `${formatNumber(Math.floor(dish.count))}<span class="dish-count-unit">個</span>`;
  }
  if (stockEl) {
    stockEl.textContent = formatNumber(Math.floor(state.stock[dish.bacteriaId] || 0));
  }
  if (progressEl) {
    const fillPct = Math.min(100, (dish.count / capacity) * 100);
    progressEl.style.width = `${fillPct}%`;
  }

  // 環境距離を計算（バッジ色・効率色に共用）
  const phDist = getEnvDistance("ph", baseBacteria.environment?.ph || "neutral", dishEnv.ph);
  const tempDist = getEnvDistance("temperature", baseBacteria.environment?.temperature || "medium", dishEnv.temperature);

  // 環境バッジを再レンダリング（環境変更時にも色が正しく更新される）
  const bacteriaColorU = baseBacteria.color || "rgba(255,255,255,0.5)";
  if (envBadgesEl) {
    envBadgesEl.innerHTML =
      renderEnvBadge("ph", dishEnv.ph, phDist, bacteriaColorU) +
      renderEnvBadge("temperature", dishEnv.temperature, tempDist, bacteriaColorU);
  }

  const effGrowth = calcEffectiveGrowth(bacteria, dishEnv, envBonus, mediumMultiplier);
  const vitality = bacteria.stats.vitality ?? 50;

  // プログレスバーの菌色オーバーレイ（均衡点に近づくほど不透明に）
  if (overlayEl) {
    const equilibrium = calcEquilibriumPoint(vitality, capacity);
    const overlayOpacity = equilibrium > 0 ? Math.min(1, dish.count / equilibrium) : 0;
    overlayEl.style.opacity = overlayOpacity;
  }

  const netGps = calcNetGrowthPerSecond(dish.count, effGrowth, vitality, capacity);
  if (rateEl) {
    if (!isFinite(netGps)) {
      rateEl.textContent = ""; // NaN/Infinity は非表示
    } else {
      const sign = netGps >= 0 ? "+" : "";
      rateEl.textContent = `${sign}${formatGrowthRate(netGps)}/秒`;
    }
  }

  // 均衡点到達アイコン: 増殖速度が+0.1未満のときに表示
  if (warnEl) {
    const atEquilibrium = isFinite(netGps) && netGps < 0.1;
    warnEl.style.display = atEquilibrium ? "inline-flex" : "none";
    if (overlayEl) overlayEl.classList.toggle("dish-progress-overlay--pulsing", atEquilibrium);
    if (atEquilibrium && !warnEl._hintBound) {
      warnEl._hintBound = true;
      warnEl.addEventListener("click", (e) => {
        e.stopPropagation();
        showEquilibriumHint(warnEl);
      });
    }
  }
  if (effEl) {
    // 増殖効率の色: 両方一致→菌固有色, 対角不一致が1つでもある→赤, それ以外→デフォルト
    const allGreen = phDist === 0 && tempDist === 0;
    const anyRed = phDist === 2 || tempDist === 2;
    effEl.className = `dish-efficiency${allGreen ? " eff-optimal" : anyRed ? " eff-red" : ""}`;
    effEl.style.setProperty("--eff-optimal-color", bacteriaColorU);

    const efficiency = calcGrowthEfficiency(bacteria, dishEnv, envBonus, mediumMultiplier);
    if (!isFinite(efficiency)) {
      effEl.innerHTML = `増殖効率<strong>—%</strong>`;
    } else {
      const pct = Math.round(efficiency * 100);
      effEl.innerHTML = `増殖効率<strong>${pct}%</strong>`;
    }
  }
}

// 均衡点ヒントのdismissリスナーを一元管理（複数登録を防ぐ）
let _equilibriumHintDismiss = null;

function showEquilibriumHint(triggerEl) {
  // 同じ⚠️を再タップ → トグル閉じ
  const existing = document.querySelector(".dish-equilibrium-hint");
  if (existing && existing.dataset.trigger === triggerEl.dataset.warnDish) {
    existing.remove();
    if (_equilibriumHintDismiss) {
      document.removeEventListener("click", _equilibriumHintDismiss);
      _equilibriumHintDismiss = null;
    }
    return;
  }
  // 別のヒントが開いていれば閉じる
  existing?.remove();
  if (_equilibriumHintDismiss) {
    document.removeEventListener("click", _equilibriumHintDismiss);
    _equilibriumHintDismiss = null;
  }

  // シャーレ（canvas-wrapper）内に配置
  const canvasWrapper = triggerEl.closest(".dish-slide")?.querySelector(".dish-canvas-wrapper");
  if (!canvasWrapper) return;

  const hint = document.createElement("div");
  hint.className = "dish-equilibrium-hint";
  hint.dataset.trigger = triggerEl.dataset.warnDish;
  hint.textContent = "菌の増殖速度が著しく低下しています。採取でシャーレ内の個体数を削減することで増殖速度が回復します。";
  canvasWrapper.appendChild(hint);

  // バブル段階で閉じる（⚠️タップはstopPropagationで除外済み）
  _equilibriumHintDismiss = (e) => {
    if (hint.contains(e.target)) return;
    hint.remove();
    document.removeEventListener("click", _equilibriumHintDismiss);
    _equilibriumHintDismiss = null;
  };
  // 同フレームのイベントを無視するため遅延登録
  requestAnimationFrame(() => {
    document.addEventListener("click", _equilibriumHintDismiss);
  });
}

function updateSwiperPosition(animate = true) {
  const track = document.getElementById("dishSwiperTrack");
  if (!track) return;
  if (!animate) track.classList.add("dragging");
  else track.classList.remove("dragging");

  const offset = -(selectedDishIndex * 100);
  track.style.transform = `translateX(${offset}%)`;

  if (!animate) {
    requestAnimationFrame(() => track.classList.remove("dragging"));
  }
}

function setupRendererForSlide(index) {
  if (renderer) { renderer.stop(); renderer = null; }

  const canvas = document.querySelector(`.dish-canvas[data-dish="${index}"]`);
  if (!canvas) return;

  const dish = state.petriDishes[index];
  if (!dish) return;

  renderer = new PetriRenderer(canvas);
  const b = dish.bacteriaId ? bacteriaMap[dish.bacteriaId] : null;
  renderer.update(dish, b, getPetriDishCapacity(state));
  renderer.start();
}

function renderDishIndicator() {
  const container = document.getElementById("dishIndicator");
  if (!container) return;
  const maxSlots = state.upgrades.petriDishSlots;
  container.innerHTML = "";
  for (let i = 0; i < MAX_DISH_SLIDES; i++) {
    const dot = document.createElement("div");
    dot.className = "dish-dot";
    if (i === selectedDishIndex) dot.classList.add("active");
    if (i >= maxSlots) dot.classList.add("locked");
    container.appendChild(dot);
  }
}

function updateDishIndicator() {
  document.querySelectorAll(".dish-dot").forEach((dot, i) => {
    dot.classList.toggle("active", i === selectedDishIndex);
  });
}

// === スワイプ操作 ===
function setupSwipe() {
  const swiper = document.getElementById("dishSwiper");
  if (!swiper) return;

  swiper.addEventListener("touchstart", onSwipeStart, { passive: true });
  swiper.addEventListener("touchmove", onSwipeMove, { passive: false });
  swiper.addEventListener("touchend", onSwipeEnd);
  swiper.addEventListener("mousedown", onSwipeStart);
  swiper.addEventListener("mousemove", onSwipeMove);
  swiper.addEventListener("mouseup", onSwipeEnd);
  swiper.addEventListener("mouseleave", onSwipeEnd);
}

function getSwipeX(e) { return e.touches ? e.touches[0].clientX : e.clientX; }
function getSwipeY(e) { return e.touches ? e.touches[0].clientY : e.clientY; }

function onSwipeStart(e) {
  const target = e.target;
  if (target.classList.contains("env-slider") || target.closest(".env-slider-wrap")) return;
  if (target.closest("[data-action='harvest']") || target.closest(".btn--pill") || target.closest("button")) return;

  const x = getSwipeX(e);
  const y = getSwipeY(e);
  swipeStartX = x;
  isSwiping = true;
  tapStartX = x;
  tapStartY = y;
  hasMoved = false;

  document.getElementById("dishSwiperTrack").classList.add("dragging");
}

function onSwipeMove(e) {
  if (!isSwiping) return;
  const x = getSwipeX(e);
  const deltaX = x - swipeStartX;

  if (Math.abs(x - tapStartX) > 5 || Math.abs(getSwipeY(e) - tapStartY) > 5) {
    hasMoved = true;
    cancelLongPress();
  }

  if (Math.abs(deltaX) > 10 && e.cancelable) e.preventDefault();

  const track = document.getElementById("dishSwiperTrack");
  const baseOffset = -(selectedDishIndex * 100);
  const swipePercent = (deltaX / track.parentElement.offsetWidth) * 100;
  track.style.transform = `translateX(${baseOffset + swipePercent}%)`;
}

function onSwipeEnd(e) {
  if (!isSwiping) return;
  isSwiping = false;

  const track = document.getElementById("dishSwiperTrack");
  track.classList.remove("dragging");

  const endX = e.changedTouches ? e.changedTouches[0].clientX : e.clientX;
  const totalDelta = endX - swipeStartX;

  const maxSlots = state.upgrades.petriDishSlots;
  const prevIndex = selectedDishIndex;

  if (Math.abs(totalDelta) > SWIPE_THRESHOLD) {
    if (totalDelta < 0 && selectedDishIndex < maxSlots - 1) selectedDishIndex++;
    else if (totalDelta > 0 && selectedDishIndex > 0) selectedDishIndex--;
  }

  updateSwiperPosition(true);
  updateDishIndicator();

  if (prevIndex !== selectedDishIndex) {
    setupRendererForSlide(selectedDishIndex);
  }
  hasMoved = false;
}

// === 長押し採取 ===
function calcTapHarvestAmount(dish) {
  const harvestLevel = state.upgrades.harvestAmount || 1;
  const idx = Math.min(harvestLevel - 1, getHarvestAmountsTable().length - 1);
  const amount = getHarvestAmountsTable()[idx];
  return Math.min(amount, Math.floor(dish.count));
}

function handleTapHarvest(index, event) {
  const dish = state.petriDishes[index];
  if (!dish || !dish.bacteriaId || dish.count <= 1) return;
  const tapAmount = calcTapHarvestAmount(dish);
  const harvested = harvest(state, dish, tapAmount);
  if (harvested > 0) {
    saveGame(state);
    updateSlideInfo(index);
    showHarvestPopup(event, harvested);
  }
}

function startLongPress(index, event) {
  cancelLongPress();
  longPressCount = 0;
  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    if (hasMoved) return;
    doLongPressHarvest(index, event);
    scheduleLongPressRepeat(index, event);
  }, LONG_PRESS_DELAY);
}

function scheduleLongPressRepeat(index, event) {
  const stage = Math.min(Math.floor(longPressCount / LONG_PRESS_ACCEL_EVERY), LONG_PRESS_INTERVALS.length - 1);
  longPressInterval = setTimeout(() => {
    doLongPressHarvest(index, event);
    scheduleLongPressRepeat(index, event);
  }, LONG_PRESS_INTERVALS[stage]);
}

function doLongPressHarvest(index, event) {
  const dish = state.petriDishes[index];
  if (!dish || !dish.bacteriaId || dish.count <= 1) { cancelLongPress(); return; }
  longPressCount++;
  const tapAmount = calcTapHarvestAmount(dish);
  const harvested = harvest(state, dish, tapAmount);
  if (harvested > 0) {
    updateSlideInfo(index);
    showHarvestPopup(event, harvested);
  }
}

function endLongPress(index, event) {
  const wasLongPress = longPressTimer === null && longPressCount > 0;
  cancelLongPress();
  if (!wasLongPress && !hasMoved) handleTapHarvest(index, event);
  if (wasLongPress) saveGame(state);
}

function cancelLongPress() {
  if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  if (longPressInterval) { clearTimeout(longPressInterval); longPressInterval = null; }
  longPressCount = 0;
}

function showHarvestPopup(event, amount) {
  const slide = event.target.closest(".dish-slide");
  const wrapper = slide ? slide.querySelector(".dish-canvas-wrapper") : null;
  if (!wrapper) return;
  const popup = document.createElement("div");
  popup.className = "harvest-popup";
  popup.textContent = `+${formatNumber(amount)}`;
  const rect = wrapper.getBoundingClientRect();
  popup.style.left = `${rect.width / 2}px`;
  popup.style.top = `${rect.height * 0.3}px`;
  wrapper.appendChild(popup);
  popup.addEventListener("animationend", () => popup.remove());
}

// === フリーシャーレの環境設定スライダー ===
function renderInlineEnvControls(container, dish) {
  if (!container) return;

  const env = dish.environmentOverride || { temperature: "medium", ph: "neutral" };
  const tempIndex = TEMP_VALUES.indexOf(env.temperature);
  const phIndex = PH_VALUES.indexOf(env.ph);

  container.innerHTML = `
    <div class="env-col">
      <span class="env-label">🌡️</span>
      <div class="env-slider-wrap">
        <input type="range" class="env-slider" data-env-type="temperature" min="0" max="2" step="1" value="${tempIndex >= 0 ? tempIndex : 1}">
        <div class="env-slider-labels">
          ${TEMP_VALUES.map((t, i) => `<span class="env-slider-label ${i === tempIndex ? "active" : ""}" data-temp-label="${i}">${ENV_LABELS.temperature[t]}</span>`).join("")}
        </div>
      </div>
    </div>
    <div class="env-col">
      <span class="env-label">🧪</span>
      <div class="env-slider-wrap">
        <input type="range" class="env-slider" data-env-type="ph" min="0" max="2" step="1" value="${phIndex >= 0 ? phIndex : 1}">
        <div class="env-slider-labels">
          ${PH_VALUES.map((p, i) => `<span class="env-slider-label ${i === phIndex ? "active" : ""}" data-ph-label="${i}">${ENV_LABELS.ph[p]}</span>`).join("")}
        </div>
      </div>
    </div>
  `;

  const dishIndex = parseInt(container.dataset.envDish);

  container.querySelector('[data-env-type="temperature"]').addEventListener("input", (e) => {
    const val = parseInt(e.target.value);
    setEnvironment(dish, { temperature: TEMP_VALUES[val] });
    saveGame(state);
    container.querySelectorAll("[data-temp-label]").forEach((lbl, i) => lbl.classList.toggle("active", i === val));
    updateSlideInfo(dishIndex);
  });

  container.querySelector('[data-env-type="ph"]').addEventListener("input", (e) => {
    const val = parseInt(e.target.value);
    setEnvironment(dish, { ph: PH_VALUES[val] });
    saveGame(state);
    container.querySelectorAll("[data-ph-label]").forEach((lbl, i) => lbl.classList.toggle("active", i === val));
    updateSlideInfo(dishIndex);
  });
}

// === モーダル: 売却（スライダー） ===
function setupActionModals() {
  // 依頼モーダル
  document.getElementById("questBtn").addEventListener("click", openQuestModal);
  document.getElementById("questModalClose").addEventListener("click", closeQuestModal);
  document.getElementById("questModal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeQuestModal();
  });

  // 売却モーダル
  const sellSlider = document.getElementById("sellModalSlider");
  const sellCount = document.getElementById("sellModalCount");
  const sellTotal = document.getElementById("sellModalTotal");

  sellSlider.addEventListener("input", () => {
    if (!sellModalBacteriaId) return;
    const b = bacteriaMap[sellModalBacteriaId];
    const amount = parseInt(sellSlider.value);
    sellCount.textContent = formatNumber(amount);
    sellTotal.textContent = `${formatNumber(calcDeliveryIncome(b, amount))} G`;
  });

  document.getElementById("sellModalConfirm").addEventListener("click", () => {
    if (!sellModalBacteriaId) return;
    const b = bacteriaMap[sellModalBacteriaId];
    const amount = parseInt(sellSlider.value);
    if (amount <= 0) { closeSellModal(); return; }
    const result = deliver(state, sellModalBacteriaId, b, amount);
    if (result.success) {
      audioManager.playSe("sell");
      saveGame(state);
      updateHeader();
      if (currentPanel === "storage") renderStockTab();
    }
    closeSellModal();
  });

  document.getElementById("sellModalCancel").addEventListener("click", closeSellModal);
  document.getElementById("sellModal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeSellModal();
  });

  // 配置モーダル
  const placeSlider = document.getElementById("placeModalSlider");
  const placeCount = document.getElementById("placeModalCount");

  placeSlider.addEventListener("input", () => {
    placeCount.textContent = formatNumber(parseInt(placeSlider.value));
  });

  document.getElementById("placeModalConfirm").addEventListener("click", () => {
    if (!placeModalBacteriaId) return;
    const dish = state.petriDishes[selectedDishIndex];
    if (!dish) { closePlaceModal(); return; }

    const amount = parseInt(placeSlider.value);
    if (amount <= 0) { closePlaceModal(); return; }

    // 既存の菌を回収してからクリア
    if (dish.bacteriaId) {
      harvest(state, dish);
      clearDish(dish);
    }

    const stockCount = state.stock[placeModalBacteriaId] || 0;
    const capacity = getPetriDishCapacity(state);
    const maxAllowed = Math.floor(capacity * 0.25); // 容量25%上限（最低均衡保証値）
    const placeAmount = Math.min(amount, stockCount, maxAllowed);
    if (placeAmount <= 0) { closePlaceModal(); return; }

    audioManager.playSe("place");
    state.stock[placeModalBacteriaId] -= placeAmount;
    if (state.stock[placeModalBacteriaId] <= 0) delete state.stock[placeModalBacteriaId];

    dish.bacteriaId = placeModalBacteriaId;
    dish.count = placeAmount;
    dish.lastUpdated = Date.now();

    saveGame(state);
    closePlaceModal();
    rebuildSlide(selectedDishIndex);
  });

  document.getElementById("placeModalCancel").addEventListener("click", closePlaceModal);
  document.getElementById("placeModal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closePlaceModal();
  });
}

function openSellModal(bacteriaId) {
  const b = bacteriaMap[bacteriaId];
  const stock = state.stock[bacteriaId] || 0;
  const maxSell = Math.max(0, Math.floor(stock) - 10);
  if (maxSell <= 0) return;

  sellModalBacteriaId = bacteriaId;

  const unitPrice = Math.floor(calcUnitPrice(b));
  document.getElementById("sellModalBacteriaInfo").innerHTML = `
    ${renderBacteriaMiniDish(b.color, "modal-bacteria-dot", bacteriaId)}
    <span class="modal-bacteria-name">${b.name}</span>
    <span class="modal-bacteria-stock">所持 <strong>${formatNumber(Math.floor(stock))}</strong> 個</span>
  `;
  document.getElementById("sellModalUnitPrice").textContent = `単価 ${unitPrice}G`;

  const slider = document.getElementById("sellModalSlider");
  slider.min = 0;
  slider.max = maxSell;
  slider.value = 0;

  document.getElementById("sellModalCount").textContent = "0";
  document.getElementById("sellModalTotal").textContent = "0 G";

  document.getElementById("sellModal").classList.add("visible");
  document.body.style.overflow = "hidden";
}

function closeSellModal() {
  document.getElementById("sellModal").classList.remove("visible");
  document.body.style.overflow = "";
  sellModalBacteriaId = null;
}

function openPlaceModal(bacteriaId) {
  const b = bacteriaMap[bacteriaId];
  const stock = state.stock[bacteriaId] || 0;
  const maxPlace = Math.floor(stock);
  if (maxPlace <= 0) return;

  placeModalBacteriaId = bacteriaId;

  document.getElementById("placeModalBacteriaInfo").innerHTML = `
    ${renderBacteriaMiniDish(b.color, "modal-bacteria-dot", bacteriaId)}
    <span class="modal-bacteria-name">${b.name}</span>
    <span class="modal-bacteria-stock">所持 <strong>${formatNumber(maxPlace)}</strong> 個</span>
  `;

  const capacity = getPetriDishCapacity(state);
  // 配置上限 = 容量の25%（最低均衡保証値）。超えると均衡点以上の配置になりマイナス増殖スタートになるため
  const maxAllowed = Math.floor(capacity * 0.25);
  const slider = document.getElementById("placeModalSlider");
  slider.min = 1;
  slider.max = Math.min(maxPlace, maxAllowed);
  slider.value = Math.min(10, maxPlace, maxAllowed);

  document.getElementById("placeModalCount").textContent = formatNumber(parseInt(slider.value));
  const capEl = document.getElementById("placeModalCapacity");
  if (capEl) capEl.textContent = `上限 ${formatNumber(maxAllowed)} 個（容量の25%）`;

  document.getElementById("placeModal").classList.add("visible");
  document.body.style.overflow = "hidden";
}

function closePlaceModal() {
  document.getElementById("placeModal").classList.remove("visible");
  document.body.style.overflow = "";
  placeModalBacteriaId = null;
}

// === モーダル: 菌を選択（入れ替え→配置モーダルへ） ===
function openBacteriaModal() {
  const dish = state.petriDishes[selectedDishIndex];
  if (!dish) return;

  const overlay = document.getElementById("bacteriaModal");
  const list = document.getElementById("bacteriaModalList");
  const titleEl = document.getElementById("bacteriaModalTitle");
  const subtitleEl = document.getElementById("bacteriaModalSubtitle");
  if (titleEl) titleEl.textContent = "菌を選択";
  if (subtitleEl) {
    subtitleEl.textContent = "現在のシャーレの菌は全て検体室に送られます";
    subtitleEl.style.display = "";
  }

  const available = Object.entries(state.stock)
    .filter(([, count]) => count > 0)
    .map(([id, count]) => ({ ...bacteriaMap[id], stockCount: count }))
    .filter(b => b.id);

  if (available.length === 0) {
    list.innerHTML = `<div class="stock-empty">配置可能な菌がストックにありません。<br>ショップで購入しましょう。</div>`;
  } else {
    const ratings_map = {};
    list.innerHTML = available.map(b => {
      const ratings = getBacteriaRatings(b);
      return `
        <div class="modal-option" data-place="${b.id}" style="cursor:pointer">
          <span class="modal-option-color" style="background:${b.color}"></span>
          <div>
            <div class="modal-option-text">${b.name}</div>
            <div class="modal-option-sub">ストック: ${formatNumber(Math.floor(b.stockCount))}個体</div>
          </div>
        </div>
      `;
    }).join("");
  }

  // 菌が入っているシャーレには「空にする」オプションを追加
  if (dish.bacteriaId) {
    list.innerHTML += `
      <div class="modal-divider" style="margin:4px 0"></div>
      <div class="modal-option modal-option--clear" data-clear-dish style="cursor:pointer">
        <div>
          <div class="modal-option-text">シャーレを空にする</div>
          <div class="modal-option-sub">現在の菌は全て検体室に移されます</div>
        </div>
      </div>
    `;
  }

  overlay.classList.add("visible");

  list.querySelectorAll("[data-place]").forEach(opt => {
    opt.addEventListener("click", () => {
      const id = opt.dataset.place;
      overlay.classList.remove("visible");
      openPlaceModal(id);
    });
  });

  const clearBtn = list.querySelector("[data-clear-dish]");
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      harvest(state, dish);
      clearDish(dish);
      saveGame(state);
      overlay.classList.remove("visible");
      rebuildSlide(selectedDishIndex);
    });
  }

  document.getElementById("bacteriaModalClose").onclick = () => overlay.classList.remove("visible");
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.classList.remove("visible");
  });
}

// === モーダル: シャーレタイプ変更 ===
function openDishTypeModal() {
  const dish = state.petriDishes[selectedDishIndex];
  if (!dish) return;

  const overlay = document.getElementById("bacteriaModal");
  const list = document.getElementById("bacteriaModalList");
  const titleEl2 = document.getElementById("bacteriaModalTitle");
  const subtitleEl2 = document.getElementById("bacteriaModalSubtitle");
  if (titleEl2) titleEl2.textContent = "シャーレタイプを選択";
  if (subtitleEl2) subtitleEl2.style.display = "none";

  const unlocked = state.unlockedDishTypes || [];
  const unlockedTypes = dishTypeList.filter(dt => unlocked.includes(dt.id));

  if (unlockedTypes.length === 0) {
    list.innerHTML = `<div class="stock-empty">解放済みのシャーレタイプがありません。</div>`;
  } else {
    list.innerHTML = unlockedTypes.map(dt => {
      const isCurrent = dish.dishTypeId === dt.id;
      return `
        <div class="modal-option ${isCurrent ? "selected" : ""}" data-select-type="${dt.id}" style="cursor:pointer">
          <div>
            <div class="modal-option-text">${dt.name}${isCurrent ? " (現在)" : ""}</div>
            <div class="modal-option-sub">${dt.description} — ${formatEnv(dt.environment)}</div>
          </div>
        </div>
      `;
    }).join("");
  }

  overlay.classList.add("visible");

  list.querySelectorAll("[data-select-type]").forEach(opt => {
    opt.addEventListener("click", () => {
      const typeId = opt.dataset.selectType;
      if (changeDishType(dish, typeId, unlocked)) {
        saveGame(state);
        overlay.classList.remove("visible");
        rebuildSlide(selectedDishIndex);
      }
    });
  });

  document.getElementById("bacteriaModalClose").onclick = () => overlay.classList.remove("visible");
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.classList.remove("visible");
  });
}

// === レベルアップモーダル ===
let levelUpQueue = [];

function showLevelUpModal(levelsGained) {
  levelUpQueue = [...levelsGained];
  processLevelUpQueue();
}

function processLevelUpQueue() {
  if (levelUpQueue.length === 0) return;

  const level = levelUpQueue.shift();
  const rewardData = generateRewardChoices(level, state, bacteriaList);

  const overlay = document.getElementById("levelUpModal");
  const headerEl = document.getElementById("levelUpHeader");
  const levelEl = document.getElementById("levelUpLevel");
  const descEl = document.getElementById("levelUpDesc");
  const choicesEl = document.getElementById("levelUpChoices");

  headerEl.textContent = "LEVEL UP!";
  levelEl.textContent = `Lv.${level}`;
  choicesEl.innerHTML = "";

  if (rewardData.isMilestone) {
    descEl.textContent = "特別報酬を獲得！";
    const reward = rewardData.choices[0];
    const btn = document.createElement("button");
    btn.className = "levelup-choice levelup-choice--milestone";
    btn.innerHTML = `<div class="levelup-choice-label">${reward.label}</div><div class="levelup-choice-desc">${reward.description}</div>`;
    btn.addEventListener("click", () => {
      audioManager.playSe("level_up");
      applyReward(state, reward, bacteriaList);
      overlay.classList.remove("visible");
      updateHeader();
      renderShopPanel();
      saveGame(state);
      processLevelUpQueue();
    });
    choicesEl.appendChild(btn);
  } else {
    descEl.textContent = "報酬を1つ選択してください";
    for (const reward of rewardData.choices) {
      const btn = document.createElement("button");
      btn.className = "levelup-choice";
      btn.innerHTML = `<div class="levelup-choice-label">${reward.label}</div><div class="levelup-choice-desc">${reward.description}</div>`;
      btn.addEventListener("click", () => {
        audioManager.playSe("level_up");
        applyReward(state, reward, bacteriaList);
        overlay.classList.remove("visible");
        updateHeader();
        if (currentPanel === "shop") renderShopPanel();
        saveGame(state);
        processLevelUpQueue();
      });
      choicesEl.appendChild(btn);
    }
  }

  overlay.classList.add("visible");
}

// === 起動 ===
init();
