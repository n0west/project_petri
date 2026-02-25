/**
 * ui.js — engine のデータを HTML に反映する橋渡し
 * DOM操作はすべてここに集約する
 */

import { createInitialState, getPetriDishCapacity, getEnvironmentBonus, getMediumQualityMultiplier, addToStock, getBoostedBacteria } from "../engine/gameState.js";
import { calcEffectiveGrowth, calcGrowthEfficiency, calcNetGrowthPerSecond, tickGrowth, calcOfflineGrowth, placeBacteria, clearDish, harvest, setEnvironment } from "../engine/petriDish.js";
import { calcUnitPrice, calcDeliveryIncome, deliver } from "../engine/economy.js";
import { getAllUpgradeInfo, buyUpgrade, buyBacteria, getAvailableBacteria } from "../engine/shop.js";
import { saveGame, loadGame, hasSaveData } from "../engine/saveLoad.js";
import { GameLoop } from "../engine/gameLoop.js";
import { PetriRenderer } from "../renderer/petriRenderer.js";
import { getDishEnvironment, unlockDishType, changeDishType } from "../engine/dishTypes.js";
import { getBacteriaRatings, formatEnvironment } from "../engine/bacteriaRating.js";
import { completeQuest, getQuestRemainingTime, updateActiveQuests } from "../engine/quest.js";
import { setBalanceConfig, getHarvestAmounts } from "../engine/balanceManager.js";
import { debugBalance } from "../engine/debugBalance.js";
import { addExp, generateRewardChoices, applyReward, getExpToNextLevel, getTotalExpForLevel } from "../engine/levelUp.js";

// === 定数 ===
const CANVAS_SIZE = 300;
const AUTO_SAVE_INTERVAL = 30000;
const SWIPE_THRESHOLD = 50;
const MAX_DISH_SLIDES = 5;

const ENV_LABELS = {
  temperature: { low: "低温", medium: "中温", high: "高温" },
  ph: { acidic: "酸性", neutral: "中性", alkaline: "アルカリ性" },
};

const TEMP_VALUES = ["low", "medium", "high"];
const PH_VALUES = ["acidic", "neutral", "alkaline"];

/** 採取量テーブル（balanceConfigから取得） */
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
let currentPanel = "dish"; // "dish" | "stock" | "shop"

// スワイプ状態
let swipeStartX = 0;
let swipeCurrentX = 0;
let isSwiping = false;

// タップ採取判定用
let tapStartX = 0;
let tapStartY = 0;
let hasMoved = false;

// 長押し加速採取用
let longPressTimer = null;
let longPressInterval = null;
let longPressCount = 0;
const LONG_PRESS_DELAY = 300;            // 長押し開始までの待機(ms)
const LONG_PRESS_INTERVALS = [300, 200, 150, 100]; // 加速段階ごとの間隔(ms)
const LONG_PRESS_ACCEL_EVERY = 3;        // N回採取ごとに加速

// テーマ
const THEMES = ["dark", "white", "blueprint"];
const THEME_STORAGE_KEY = "baiyou_lab_theme";

// === ヘルパー ===

/** テーマを適用する */
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch (e) { /* ignore */ }
}

/** テーマを次に切り替える */
function cycleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "dark";
  const idx = THEMES.indexOf(current);
  const next = THEMES[(idx + 1) % THEMES.length];
  applyTheme(next);
}

/** 保存済みテーマを復元する */
function restoreTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && THEMES.includes(saved)) {
      applyTheme(saved);
      return;
    }
  } catch (e) { /* ignore */ }
  applyTheme("dark");
}

/** dishのdishTypeオブジェクトを取得 */
function getDishType(dish) {
  return dishTypeMap[dish.dishTypeId] || dishTypeMap["dish_normal"] || null;
}

/** dishの実効環境を取得 */
function getDishEnv(dish) {
  return getDishEnvironment(dish, getDishType(dish));
}

/** 菌のステータスHTML（コンパクト表示 — ストック・ショップ用） */
function renderBacteriaStats(bacteria) {
  const ratings = getBacteriaRatings(bacteria);
  const env = formatEnvironment(bacteria.environment);
  return `<div class="bacteria-stats">増殖:<span class="stat-rating">${ratings.growth}</span> 適応:<span class="stat-rating">${ratings.adaptability}</span> 単価:<span class="stat-rating">${ratings.productivity}</span> 生命力:<span class="stat-rating">${ratings.vitality}</span></div><div class="bacteria-env">最適: ${env}</div>`;
}

/** 環境を「中温・中性」形式の文字列にする */
function formatEnv(env) {
  const t = ENV_LABELS.temperature[env.temperature] || env.temperature;
  const p = ENV_LABELS.ph[env.ph] || env.ph;
  return `${t}・${p}`;
}

// === 初期化 ===
async function init() {
  // データ読み込み（菌・シャーレタイプ・バランス設定）
  const [bacRes, dtRes, bcRes] = await Promise.all([
    fetch("./data/bacteria.json"),
    fetch("./data/dishTypes.json"),
    fetch("./data/balanceConfig.json"),
  ]);
  bacteriaList = await bacRes.json();
  bacteriaMap = Object.fromEntries(bacteriaList.map(b => [b.id, b]));
  dishTypeList = await dtRes.json();
  dishTypeMap = Object.fromEntries(dishTypeList.map(dt => [dt.id, dt]));

  // バランス定数をエンジン��注入
  const balanceConfig = await bcRes.json();
  setBalanceConfig(balanceConfig);

  // デバッ���コンソール登録（ブラウザコンソールから window.debugBalance() で実行）
  window.debugBalance = () => debugBalance(bacteriaList, state);

  // ��ーブデータのロードまたは新規作成
  const saved = loadGame();
  if (saved) {
    state = saved;
  } else {
    state = createInitialState();
    // 初期菌をストックに支給
    const initialBacteria = bacteriaList.filter(b => b.unlockCondition === "initial");
    for (const b of initialBacteria) {
      addToStock(state, b.id, 10);
    }
  }

  // オフライン進行の反映
  const getBacteria = (id) => bacteriaMap[id];
  gameLoop = new GameLoop(state, getBacteria, onTick, getDishEnv, bacteriaList);
  gameLoop.applyOfflineProgress();

  // テーマ復元
  restoreTheme();
  document.getElementById("themeToggle").addEventListener("click", cycleTheme);

  // デバッグ: EXP追加ボタン
  document.getElementById("debugExpBtn").addEventListener("click", () => {
    const result = addExp(state, 100);
    updateMoney();
    if (result.levelsGained.length > 0) {
      showLevelUpModal(result.levelsGained);
    }
    saveGame(state);
  });

  // UI構築
  buildDishSlides();
  renderDishIndicator();
  setupSwipe();
  renderBottomNav();
  updateMoney();

  // ゲームループ開始
  gameLoop.start();

  // 自動セーブ
  setInterval(() => saveGame(state), AUTO_SAVE_INTERVAL);

  // ブラウザ終了・タブ切り替え時のセーブ
  window.addEventListener("beforeunload", () => saveGame(state));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      saveGame(state);
    }
  });
}

// === GameLoop コールバック ===
function onTick() {
  updateMoney();
  if (currentPanel === "dish") {
    updateCurrentSlide();
  } else if (currentPanel === "quest") {
    renderQuestPanel();
  }
  // rendererのupdateは毎tick
  const dish = state.petriDishes[selectedDishIndex];
  if (dish && renderer) {
    const b = dish.bacteriaId ? bacteriaMap[dish.bacteriaId] : null;
    renderer.update(dish, b, getPetriDishCapacity(state));
  }
}

// === ヘッダー ===
function updateMoney() {
  document.getElementById("money").textContent = `⊙ ${formatNumber(state.player.money)} G`;
  const expEl = document.getElementById("expDisplay");
  if (expEl) {
    const exp = state.player.exp || 0;
    const level = state.player.labLevel || 1;
    const currentLevelExp = getTotalExpForLevel(level);
    const nextLevelExp = getExpToNextLevel(level);
    const progress = exp - currentLevelExp;
    expEl.textContent = `Lv.${level} (${formatNumber(progress)}/${formatNumber(nextLevelExp)} EXP)`;
  }
}

// === シャーレスワイパー ===

/** 全スライドを構築する */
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

  // 初期位置を設定
  updateSwiperPosition(false);
  // 現在のスライドのrendererを起動
  setupRendererForSlide(selectedDishIndex);
}

/** 1枚のスライドの中身を描画 */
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

  if (!dish.bacteriaId) {
    slide.innerHTML = `
      <div class="dish-canvas-wrapper">
        <div class="dish-glass">
          <canvas class="dish-canvas" data-dish="${index}" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}"></canvas>
        </div>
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

  const bacteria = bacteriaMap[dish.bacteriaId];
  const harvestLevel = state.upgrades.harvestAmount || 1;
  const harvestAmount = getHarvestAmountsTable()[Math.min(harvestLevel - 1, getHarvestAmountsTable().length - 1)];

  const autoOn = state.upgrades.autoHarvest >= 1 && (state.autoHarvestEnabled !== false);
  const autoOwned = state.upgrades.autoHarvest >= 1;

  const envT = ENV_LABELS.temperature[dishEnv.temperature] || dishEnv.temperature;
  const envP = ENV_LABELS.ph[dishEnv.ph] || dishEnv.ph;

  const capacity = getPetriDishCapacity(state);
  const fillPct = Math.min(100, (dish.count / capacity) * 100);
  const ratings = getBacteriaRatings(bacteria);

  // Figmaレイアウト: 菌名+ステータス → シャーレ → ドット → 環境+個体数 → ボタン
  slide.innerHTML = `
    <div class="dish-header-info">
      <div class="dish-bacteria-name">${bacteria?.name || "不明"}</div>
      <div class="dish-bacteria-stats">増殖 <span class="stat-val">${ratings.growth}</span>　適応 <span class="stat-val">${ratings.adaptability}</span>　単価 <span class="stat-val">${ratings.productivity}</span>　生命力 <span class="stat-val">${ratings.vitality}</span></div>
    </div>

    <div class="dish-canvas-wrapper">
      <div class="dish-glass">
        <canvas class="dish-canvas" data-dish="${index}" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}"></canvas>
      </div>
    </div>

    <div class="dish-status-area">
      <div class="dish-status-left">
        <div class="dish-env-label">現在の環境</div>
        <div class="dish-env-badges" data-env-badges-dish="${index}">
          <span class="env-badge">${envP}</span>
          <span class="env-badge">${envT}</span>
        </div>
      </div>
      <div class="dish-status-right">
        <div class="dish-capacity" data-cap-dish="${index}">上限: ${formatNumber(capacity)}</div>
        <div class="dish-count" data-count-dish="${index}">${formatNumber(Math.floor(dish.count))}<span class="dish-count-unit">個</span></div>
        <div class="dish-progress-bar"><div class="dish-progress-fill" data-progress-dish="${index}" style="width:${fillPct}%"></div></div>
        <div class="dish-count-sub">
          <span class="dish-efficiency" data-eff-dish="${index}"></span>
          <span class="dish-growth-rate" data-rate-dish="${index}"></span>
        </div>
      </div>
    </div>

    ${!isFixed ? `<div class="dish-env-controls" data-env-dish="${index}"></div>` : ""}

    <div class="dish-button-row">
      <div class="dish-button-col">
        ${autoOwned ? `
          <button class="btn--pill ${autoOn ? "active" : ""}" data-action="toggle-auto" data-dish="${index}">
            <img class="pill-icon-img" src="assets/Icons/check.svg" alt="" width="16" height="16">
            <span class="pill-text">${autoOn ? "自動回収ON" : "自動回収OFF"}<br><span class="pill-sub">${harvestAmount}個/分</span></span>
          </button>
        ` : ""}
        <button class="btn--pill" data-action="change" data-dish="${index}">
          <img class="pill-icon-img" src="assets/Icons/exchange.svg" alt="" width="16" height="16">
          <span class="pill-text">菌の入れ替え</span>
        </button>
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

  // フリーシャーレの環境設定スライダー
  if (!isFixed) {
    renderInlineEnvControls(slide.querySelector(`[data-env-dish="${index}"]`), dish);
  }

  // 個体数と増殖速度を即時更新
  updateSlideInfo(index);

  slide.querySelector("[data-action='change']").addEventListener("click", () => {
    selectedDishIndex = index;
    openBacteriaModal();
  });

  // 自動回収トグルボタン
  const autoToggleBtn = slide.querySelector("[data-action='toggle-auto']");
  if (autoToggleBtn) {
    autoToggleBtn.addEventListener("click", () => {
      state.autoHarvestEnabled = !state.autoHarvestEnabled;
      const newOn = state.autoHarvestEnabled;
      autoToggleBtn.classList.toggle("active", newOn);
      const pillIcon = autoToggleBtn.querySelector(".pill-icon-img");
      const pillText = autoToggleBtn.querySelector(".pill-text");
      if (pillIcon) pillIcon.style.opacity = newOn ? "1" : "0.3";
      if (pillText) pillText.innerHTML = `${newOn ? "自動回収ON" : "自動回収OFF"}<br><span class="pill-sub">${harvestAmount}個/分</span>`;
      saveGame(state);
    });
  }

  // 採取ボタン: タップ＆長押し
  const harvestBtn = slide.querySelector("[data-action='harvest']");
  if (harvestBtn) {
    harvestBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      startLongPress(index, e);
    });
    harvestBtn.addEventListener("pointerup", (e) => {
      endLongPress(index, e);
    });
    harvestBtn.addEventListener("pointerleave", () => {
      cancelLongPress();
    });
    harvestBtn.addEventListener("pointercancel", () => {
      cancelLongPress();
    });
  }
}

/** 特定のスライドだけ再構築 */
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

/** 現在のスライドの表示情報を更新 */
function updateCurrentSlide() {
  updateSlideInfo(selectedDishIndex);
}

/** 特定スライドの個体数・増殖速度・プログレスバーを更新 */
function updateSlideInfo(index) {
  const dish = state.petriDishes[index];
  if (!dish || !dish.bacteriaId) return;

  const baseBacteria = bacteriaMap[dish.bacteriaId];
  if (!baseBacteria) return;

  const bacteria = getBoostedBacteria(baseBacteria, state);

  const countEl = document.querySelector(`[data-count-dish="${index}"]`);
  const rateEl = document.querySelector(`[data-rate-dish="${index}"]`);
  const progressEl = document.querySelector(`[data-progress-dish="${index}"]`);

  const dishEnv = getDishEnv(dish);
  const envBonus = getEnvironmentBonus(state);
  const mediumMultiplier = getMediumQualityMultiplier(state);
  const capacity = getPetriDishCapacity(state);

  if (countEl) {
    countEl.innerHTML = `${formatNumber(Math.floor(dish.count))}<span class="dish-count-unit">個</span>`;
  }

  if (progressEl) {
    const fillPct = Math.min(100, (dish.count / capacity) * 100);
    progressEl.style.width = `${fillPct}%`;
  }

  const effGrowth = calcEffectiveGrowth(bacteria, dishEnv, envBonus, mediumMultiplier);
  const deathRate = bacteria.stats.deathRate || 0;

  if (rateEl) {
    const netGps = calcNetGrowthPerSecond(dish.count, effGrowth, deathRate, capacity);
    const sign = netGps >= 0 ? "+" : "";
    rateEl.textContent = `${sign}${formatGrowthRate(netGps)}/秒`;
  }

  const effEl = document.querySelector(`[data-eff-dish="${index}"]`);
  if (effEl) {
    const efficiency = calcGrowthEfficiency(bacteria, dishEnv, envBonus, mediumMultiplier, dish.count, capacity);
    const pct = Math.round(efficiency * 100);
    effEl.textContent = `増殖効率 ${pct}%`;
  }

}

/** スワイパーの位置を更新 */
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

/** 指定スライドのCanvasにrendererをセット */
function setupRendererForSlide(index) {
  if (renderer) {
    renderer.stop();
    renderer = null;
  }

  const canvas = document.querySelector(`.dish-canvas[data-dish="${index}"]`);
  if (!canvas) return;

  const dish = state.petriDishes[index];
  if (!dish) return;

  renderer = new PetriRenderer(canvas);
  const b = dish.bacteriaId ? bacteriaMap[dish.bacteriaId] : null;
  renderer.update(dish, b, getPetriDishCapacity(state));
  renderer.start();
}

/** インジケータードットを描画 */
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

/** インジケーターのactive状態だけ更新 */
function updateDishIndicator() {
  const dots = document.querySelectorAll(".dish-dot");
  dots.forEach((dot, i) => {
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

function getSwipeX(e) {
  return e.touches ? e.touches[0].clientX : e.clientX;
}

function getSwipeY(e) {
  return e.touches ? e.touches[0].clientY : e.clientY;
}

function onSwipeStart(e) {
  const target = e.target;
  if (target.classList.contains("env-slider") || target.closest(".env-slider-wrap")) return;
  // 採取ボタンやその他のボタン操作時はスワイプを開始しない
  if (target.closest("[data-action='harvest']") || target.closest(".btn--pill") || target.closest("button")) return;

  const x = getSwipeX(e);
  const y = e.touches ? e.touches[0].clientY : e.clientY;
  swipeStartX = x;
  swipeCurrentX = x;
  isSwiping = true;
  tapStartX = x;
  tapStartY = y;
  hasMoved = false;

  const track = document.getElementById("dishSwiperTrack");
  track.classList.add("dragging");
}

function onSwipeMove(e) {
  if (!isSwiping) return;

  const x = getSwipeX(e);
  const deltaX = x - swipeStartX;

  if (Math.abs(x - tapStartX) > 5 || Math.abs(getSwipeY(e) - tapStartY) > 5) {
    hasMoved = true;
    cancelLongPress();
  }

  if (Math.abs(deltaX) > 10 && e.cancelable) {
    e.preventDefault();
  }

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
    if (totalDelta < 0 && selectedDishIndex < maxSlots - 1) {
      selectedDishIndex++;
    } else if (totalDelta > 0 && selectedDishIndex > 0) {
      selectedDishIndex--;
    }
  }

  updateSwiperPosition(true);
  updateDishIndicator();

  // rendererの再構築はスライドが実際に切り替わった時のみ（タップでのリフレッシュ防止）
  if (prevIndex !== selectedDishIndex) {
    setupRendererForSlide(selectedDishIndex);
  }

  // スワイプ完了後にフラグをリセット（次の採取ボタン操作を阻害しないため）
  hasMoved = false;
}

// === タップ・長押し採取 ===

/** タップ1回あたりの採取量を計算 */
function calcTapHarvestAmount(dish) {
  const harvestLevel = state.upgrades.harvestAmount || 1;
  const idx = Math.min(harvestLevel - 1, getHarvestAmountsTable().length - 1);
  const amount = getHarvestAmountsTable()[idx];
  return Math.min(amount, Math.floor(dish.count));
}

/** タップ採取を実行 */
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

/** 長押し開始 */
function startLongPress(index, event) {
  cancelLongPress();
  longPressCount = 0;

  // 一定時間後に長押しモード開始（スワイプ中ならキャンセル）
  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    if (hasMoved) return;
    doLongPressHarvest(index, event);
    scheduleLongPressRepeat(index, event);
  }, LONG_PRESS_DELAY);
}

/** 長押し中の連続採取 */
function scheduleLongPressRepeat(index, event) {
  const stage = Math.min(
    Math.floor(longPressCount / LONG_PRESS_ACCEL_EVERY),
    LONG_PRESS_INTERVALS.length - 1
  );
  const interval = LONG_PRESS_INTERVALS[stage];

  longPressInterval = setTimeout(() => {
    doLongPressHarvest(index, event);
    scheduleLongPressRepeat(index, event);
  }, interval);
}

/** 長押し中の1回採取 */
function doLongPressHarvest(index, event) {
  const dish = state.petriDishes[index];
  if (!dish || !dish.bacteriaId || dish.count <= 1) {
    cancelLongPress();
    return;
  }
  longPressCount++;
  const tapAmount = calcTapHarvestAmount(dish);
  const harvested = harvest(state, dish, tapAmount);
  if (harvested > 0) {
    updateSlideInfo(index);
    showHarvestPopup(event, harvested);

  }
}

/** 長押し終了（指を離した） */
function endLongPress(index, event) {
  const wasLongPress = longPressTimer === null && longPressCount > 0;
  cancelLongPress();

  // 長押しでなければタップ採取
  if (!wasLongPress && !hasMoved) {
    handleTapHarvest(index, event);
  }

  // 長押し終了時にまとめてセーブ
  if (wasLongPress) {
    saveGame(state);
  }
}

/** 長押しキャンセル */
function cancelLongPress() {
  if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  if (longPressInterval) { clearTimeout(longPressInterval); longPressInterval = null; }
  longPressCount = 0;
}

/** 採取エフェクト（数値ポップアップ） */
function showHarvestPopup(event, amount) {
  // ボタンから親のslide内のcanvas-wrapperを探す
  const slide = event.target.closest(".dish-slide");
  const wrapper = slide ? slide.querySelector(".dish-canvas-wrapper") : null;
  if (!wrapper) return;

  const popup = document.createElement("div");
  popup.className = "harvest-popup";
  popup.textContent = `+${formatNumber(amount)}`;

  // wrapperの中央上部に表示
  const rect = wrapper.getBoundingClientRect();
  popup.style.left = `${rect.width / 2}px`;
  popup.style.top = `${rect.height * 0.3}px`;

  wrapper.appendChild(popup);
  popup.addEventListener("animationend", () => popup.remove());
}

// === 環境設定スライダーコントロール（フリーシャーレ用） ===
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
          ${TEMP_VALUES.map((t, i) => `
            <span class="env-slider-label ${i === tempIndex ? "active" : ""}" data-temp-label="${i}">${ENV_LABELS.temperature[t]}</span>
          `).join("")}
        </div>
      </div>
    </div>
    <div class="env-col">
      <span class="env-label">🧪</span>
      <div class="env-slider-wrap">
        <input type="range" class="env-slider" data-env-type="ph" min="0" max="2" step="1" value="${phIndex >= 0 ? phIndex : 1}">
        <div class="env-slider-labels">
          ${PH_VALUES.map((p, i) => `
            <span class="env-slider-label ${i === phIndex ? "active" : ""}" data-ph-label="${i}">${ENV_LABELS.ph[p]}</span>
          `).join("")}
        </div>
      </div>
    </div>
  `;

  const dishIndex = parseInt(container.dataset.envDish);

  const tempSlider = container.querySelector('[data-env-type="temperature"]');
  tempSlider.addEventListener("input", () => {
    const val = parseInt(tempSlider.value);
    setEnvironment(dish, { temperature: TEMP_VALUES[val] });
    saveGame(state);
    container.querySelectorAll("[data-temp-label]").forEach((lbl, i) => {
      lbl.classList.toggle("active", i === val);
    });
    updateSlideInfo(dishIndex);
  });

  const phSlider = container.querySelector('[data-env-type="ph"]');
  phSlider.addEventListener("input", () => {
    const val = parseInt(phSlider.value);
    setEnvironment(dish, { ph: PH_VALUES[val] });
    saveGame(state);
    container.querySelectorAll("[data-ph-label]").forEach((lbl, i) => {
      lbl.classList.toggle("active", i === val);
    });
    updateSlideInfo(dishIndex);
  });
}

// === ストックパネル ===
function renderStockPanel() {
  const list = document.getElementById("stockList");
  const entries = Object.entries(state.stock).filter(([, count]) => count > 0);

  if (entries.length === 0) {
    list.innerHTML = `<li class="stock-empty">ストックが空です。シャーレから採取しましょう。</li>`;
    return;
  }

  list.innerHTML = entries.map(([id, count]) => {
    const b = bacteriaMap[id];
    if (!b) return "";
    const reserve = Math.min(count, 10);
    const deliverable = Math.max(0, count - 10);
    const income = calcDeliveryIncome(b, deliverable);
    const canDeliver = deliverable > 0;
    return `
      <li class="stock-item">
        <div class="stock-item-info">
          <span class="stock-item-color" style="background:${b.color}"></span>
          <div class="stock-item-detail">
            <span class="stock-item-name">${b.name}</span>
            ${renderBacteriaStats(b)}
            <span class="stock-item-breakdown">保持 ${formatNumber(reserve)} / 納品可能 ${formatNumber(deliverable)}</span>
          </div>
        </div>
        <button class="btn stock-item-btn" data-deliver="${id}" ${canDeliver ? "" : "disabled"}>
          ${canDeliver ? `納品 → ${formatNumber(income)}G` : "保持のみ"}
        </button>
      </li>
    `;
  }).join("");

  list.querySelectorAll("[data-deliver]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.deliver;
      const b = bacteriaMap[id];
      const result = deliver(state, id, b);
      if (result.success) {
        saveGame(state);
        updateMoney();
        renderStockPanel();
        renderShopPanel();
      }
    });
  });
}

// === 依頼パネル ===
function renderQuestPanel() {
  const container = document.getElementById("questContent");
  if (!container) return;

  const quests = state.activeQuests || [];
  const now = Date.now();

  if (quests.length === 0) {
    container.innerHTML = `<div class="stock-empty">現在依頼はありません。しばらくお待ちください。</div>`;
    return;
  }

  container.innerHTML = quests.map(q => {
    const remaining = getQuestRemainingTime(q, now);
    const minutes = Math.floor(remaining / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    const timeStr = `${minutes}:${String(seconds).padStart(2, "0")}`;

    const stock = state.stock[q.bacteriaId] || 0;
    const available = Math.max(0, stock - 10);
    const canComplete = available >= q.requiredAmount;

    return `
      <div class="quest-item">
        <div class="quest-info">
          <div class="quest-title">${q.bacteriaName} を ${formatNumber(q.requiredAmount)} 個体納品</div>
          <div class="quest-timer">残り ${timeStr}</div>
          <div class="quest-stock">ストック: ${formatNumber(stock)} (納品可能: ${formatNumber(available)})</div>
        </div>
        <div class="quest-right">
          <div class="quest-reward">${q.reward} EXP</div>
          <button class="btn" data-complete-quest="${q.id}" ${canComplete ? "" : "disabled"}>納品</button>
        </div>
      </div>
    `;
  }).join("");

  container.querySelectorAll("[data-complete-quest]").forEach(btn => {
    btn.addEventListener("click", () => {
      const questId = btn.dataset.completeQuest;
      const quest = state.activeQuests.find(q => q.id === questId);
      if (!quest) return;

      const result = completeQuest(state, quest);
      if (result.success) {
        saveGame(state);
        updateMoney();
        renderQuestPanel();
        if (result.levelsGained && result.levelsGained.length > 0) {
          showLevelUpModal(result.levelsGained);
        }
      }
    });
  });
}

// === ショップパネル ===
function renderShopPanel() {
  const container = document.getElementById("shopContent");

  // 設備強化
  const upgrades = getAllUpgradeInfo(state);
  let upgradeHtml = `<div class="shop-section"><div class="shop-section-title">設備強化</div>`;
  for (const u of upgrades) {
    if (u.isMaxed) {
      upgradeHtml += `
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-name">${u.name} <span class="shop-item-maxed">Lv${u.currentLevel} MAX</span></div>
            <div class="shop-item-desc">${u.description}</div>
          </div>
        </div>`;
    } else {
      upgradeHtml += `
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-name">${u.name} <span style="color:var(--text-muted);font-size:0.75rem">Lv${u.currentLevel}</span></div>
            <div class="shop-item-desc">${u.description}</div>
          </div>
          <span class="shop-item-price">${formatNumber(u.price)}G</span>
          <button class="btn" data-upgrade="${u.id}" ${u.canBuy ? "" : "disabled"}>購入</button>
        </div>`;
    }
  }
  upgradeHtml += `</div>`;

  // シャーレ種類の解放（ゴールド）
  const unlocked = state.unlockedDishTypes || [];
  let dishTypeHtml = `<div class="shop-section"><div class="shop-section-title">シャーレ種類の解放</div>`;
  let hasUnlockable = false;
  for (const dt of dishTypeList) {
    if (dt.goldCost <= 0) continue; // 初期解放はスキップ
    const isUnlocked = unlocked.includes(dt.id);
    if (isUnlocked) {
      dishTypeHtml += `
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-name">${dt.name} <span class="shop-item-maxed">解放済み</span></div>
            <div class="shop-item-desc">${dt.description}</div>
          </div>
        </div>`;
    } else {
      hasUnlockable = true;
      const canUnlock = state.player.money >= dt.goldCost;
      dishTypeHtml += `
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-name">${dt.name}</div>
            <div class="shop-item-desc">${dt.description}</div>
          </div>
          <span class="shop-item-price">${formatNumber(dt.goldCost)}G</span>
          <button class="btn" data-unlock-dish-type="${dt.id}" ${canUnlock ? "" : "disabled"}>解放</button>
        </div>`;
    }
  }
  if (!hasUnlockable && unlocked.length >= dishTypeList.length) {
    dishTypeHtml += `<div class="stock-empty">全てのシャーレタイプを解放済みです</div>`;
  }
  dishTypeHtml += `</div>`;

  // 菌の購入
  const available = getAvailableBacteria(bacteriaList, state);
  let bacHtml = `<div class="shop-section"><div class="shop-section-title">菌の購入</div>`;
  if (available.length === 0) {
    bacHtml += `<div class="stock-empty">購入可能な菌はありません</div>`;
  } else {
    for (const b of available) {
      bacHtml += `
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-name">
              <span class="stock-item-color" style="background:${b.color};display:inline-block;vertical-align:middle;margin-right:6px"></span>
              ${b.name}
            </div>
            <div class="shop-item-desc">${b.size}サイズ・${b.rarity} — 10個体</div>
            ${renderBacteriaStats(b)}
          </div>
          <span class="shop-item-price">${formatNumber(b.price)}G</span>
          <button class="btn" data-buy-bacteria="${b.id}" ${b.canBuy ? "" : "disabled"}>購入</button>
        </div>`;
    }
  }
  bacHtml += `</div>`;

  container.innerHTML = upgradeHtml + dishTypeHtml + bacHtml;

  // イベントバインド: 設備強化
  container.querySelectorAll("[data-upgrade]").forEach(btn => {
    btn.addEventListener("click", () => {
      const result = buyUpgrade(state, btn.dataset.upgrade);
      if (result.success) {
        saveGame(state);
        updateMoney();
        renderShopPanel();
        buildDishSlides();
        renderDishIndicator();
      }
    });
  });

  // イベントバインド: シャーレタイプ解放
  container.querySelectorAll("[data-unlock-dish-type]").forEach(btn => {
    btn.addEventListener("click", () => {
      const dtId = btn.dataset.unlockDishType;
      const dt = dishTypeMap[dtId];
      if (dt && unlockDishType(state, dt)) {
        saveGame(state);
        updateMoney();
        renderShopPanel();
      }
    });
  });

  // イベントバインド: 菌の購入
  container.querySelectorAll("[data-buy-bacteria]").forEach(btn => {
    btn.addEventListener("click", () => {
      const b = bacteriaMap[btn.dataset.buyBacteria];
      const result = buyBacteria(state, b);
      if (result.success) {
        saveGame(state);
        updateMoney();
        renderShopPanel();
        renderStockPanel();
      }
    });
  });
}

// === 下部ナビゲーション ===
function renderBottomNav() {
  document.querySelectorAll(".bottom-nav-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      switchPanel(btn.dataset.panel);
    });
  });
}

function switchPanel(panel) {
  currentPanel = panel;

  document.querySelectorAll(".bottom-nav-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.panel === panel);
  });

  document.getElementById("dishSwiper").style.display = panel === "dish" ? "" : "none";
  document.getElementById("dishIndicator").style.display = panel === "dish" ? "" : "none";
  document.getElementById("stockPanel").classList.toggle("visible", panel === "stock");
  document.getElementById("questPanel").classList.toggle("visible", panel === "quest");
  document.getElementById("shopPanel").classList.toggle("visible", panel === "shop");

  if (panel === "dish") {
    buildDishSlides();
    renderDishIndicator();
  } else if (panel === "stock") {
    renderStockPanel();
  } else if (panel === "quest") {
    renderQuestPanel();
  } else if (panel === "shop") {
    renderShopPanel();
  }
}

// === モーダル: 菌を選択 ===
function openBacteriaModal() {
  const dish = state.petriDishes[selectedDishIndex];
  if (!dish) return;

  const overlay = document.getElementById("bacteriaModal");
  const list = document.getElementById("bacteriaModalList");

  const available = Object.entries(state.stock)
    .filter(([, count]) => count > 0)
    .map(([id, count]) => ({ ...bacteriaMap[id], stockCount: count }))
    .filter(b => b.id);

  if (available.length === 0) {
    list.innerHTML = `<div class="stock-empty">配置可能な菌がストックにありません。<br>ショップで購入しましょう。</div>`;
  } else {
    list.innerHTML = available.map(b => `
      <div class="modal-option" data-place="${b.id}" style="cursor:pointer">
        <span class="modal-option-color" style="background:${b.color}"></span>
        <div>
          <div class="modal-option-text">${b.name}</div>
          <div class="modal-option-sub">${b.size}サイズ | ストック: ${formatNumber(b.stockCount)}個体</div>
          ${renderBacteriaStats(b)}
        </div>
      </div>
    `).join("");
  }

  overlay.classList.add("visible");

  list.querySelectorAll("[data-place]").forEach(opt => {
    opt.addEventListener("click", () => {
      const id = opt.dataset.place;

      if (dish.bacteriaId) {
        harvest(state, dish);
        clearDish(dish);
      }

      const stockCount = state.stock[id] || 0;
      const placeCount = Math.min(stockCount, 10);
      if (placeCount <= 0) return;

      state.stock[id] -= placeCount;
      if (state.stock[id] <= 0) delete state.stock[id];

      dish.bacteriaId = id;
      dish.count = placeCount;
      dish.lastUpdated = Date.now();

      saveGame(state);
      overlay.classList.remove("visible");
      rebuildSlide(selectedDishIndex);
    });
  });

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
  const title = overlay.querySelector(".modal-title");
  if (title) title.textContent = "シャーレタイプを選択";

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
        if (title) title.textContent = "菌を選択";
        rebuildSlide(selectedDishIndex);
      }
    });
  });

  document.getElementById("bacteriaModalClose").onclick = () => {
    overlay.classList.remove("visible");
    if (title) title.textContent = "菌を選択";
  };
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) {
      overlay.classList.remove("visible");
      if (title) title.textContent = "菌を選択";
    }
  });
}

// === ユーティリティ ===
function formatNumber(n) {
  if (n >= 1e12) return (n / 1e12).toFixed(1) + "T";
  if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e4) return (n / 1e3).toFixed(1) + "K";
  return n.toLocaleString();
}

/** 増殖速度の表示フォーマット（小数第2位まで） */
function formatGrowthRate(gps) {
  if (gps >= 1e6) return formatNumber(Math.floor(gps));
  if (gps >= 100) return Math.floor(gps).toLocaleString();
  if (gps >= 1) return gps.toFixed(1);
  return gps.toFixed(2);
}

// === レベルアップモーダル ===

/** レベルアップキュー（複数レベル同時上昇時に順番に表示） */
let levelUpQueue = [];

/**
 * レベルアップモーダルを表示する
 * @param {number[]} levelsGained - 上がったレベルの配列 [2, 3, ...]
 */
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
      applyReward(state, reward, bacteriaList);
      overlay.classList.remove("visible");
      updateMoney();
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
        applyReward(state, reward, bacteriaList);
        overlay.classList.remove("visible");
        updateMoney();
        renderShopPanel();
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
