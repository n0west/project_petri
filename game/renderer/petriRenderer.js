/**
 * petriRenderer.js — シャーレ内の菌コロニーをピクセルドットで描画する
 * engine/ には依存しない。描画に必要なデータはすべて引数で受け取る。
 *
 * 方式: グリッド状に配置した固定ドットで菌の増減を表現。
 * コロニー中心から近い順にドットが埋まる。
 * ウェーブ明滅(3パターン) + 輪郭蠢き。
 * 採取は外側から自然にドットが減る形で表現。
 * 菌のサイズ(S/M/L)で形・大きさが変わる。
 */

/** コロニー数 */
const COLONY_COUNT = 4;

/** ドットサイズ（px） */
const DOT_SIZE = 3;

/** ドット間隔 */
const DOT_GAP = 1.5;

/** ウェーブ明滅の周期（ms） */
const WAVE_PERIOD = 4000;

/** ウェーブの空間周波数 */
const WAVE_SPATIAL_FREQ = 0.01;

/** 輪郭の蠢き速度 */
const EDGE_WOBBLE_SPEED = 0.0006;

/** コロニー中心の漂流速度（rad/ms） */
const COLONY_DRIFT_SPEED = 0.00015;

/** コロニー中心の漂流振幅（px） */
const COLONY_DRIFT_AMPLITUDE = 2.5;

/**
 * hex→蛍光RGB変換
 * ヴェイパーウェイブ調: 彩度・明度を大幅ブースト
 */
function hexToNeonRgb(hex) {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return [140, 255, 200];
  let r = parseInt(result[1], 16);
  let g = parseInt(result[2], 16);
  let b = parseInt(result[3], 16);

  const maxC = Math.max(r, g, b, 1);
  const boost = 255 / maxC;
  r = Math.min(255, Math.round(r * boost * 0.9 + 30));
  g = Math.min(255, Math.round(g * boost * 0.9 + 30));
  b = Math.min(255, Math.round(b * boost * 0.9 + 30));

  return [r, g, b];
}

/**
 * 簡易的な決定的乱数生成
 */
function seededRandom(seed) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  }
  return function () {
    h = (h * 1664525 + 1013904223) | 0;
    return ((h >>> 0) / 4294967296);
  };
}

/**
 * 菌IDからコロニーの配置位置を生成する（決定的）
 */
function generateColonies(bacteriaId, count) {
  const rng = seededRandom(bacteriaId || "default");
  const colonies = [];
  for (let i = 0; i < count; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = 0.1 + rng() * 0.45;
    colonies.push({
      ox: Math.cos(angle) * dist,
      oy: Math.sin(angle) * dist,
      phaseX: rng() * Math.PI * 2,
      phaseY: rng() * Math.PI * 2,
    });
  }
  return colonies;
}

/**
 * グリッドスロットを生成し、各コロニー中心からの距離でソートする
 */
function generateSlots(R, dotSize, gap, colonies, rng) {
  const step = dotSize + gap;
  const slots = [];
  const innerR = R - dotSize - 2;

  for (let y = -R + dotSize * 2; y < R - dotSize * 2; y += step) {
    for (let x = -R + dotSize * 2; x < R - dotSize * 2; x += step) {
      if (x * x + y * y < innerR * innerR) {
        let minDist = Infinity;
        let closestCol = 0;
        for (let ci = 0; ci < colonies.length; ci++) {
          const cx = colonies[ci].ox * R;
          const cy = colonies[ci].oy * R;
          const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
          if (d < minDist) {
            minDist = d;
            closestCol = ci;
          }
        }
        slots.push({
          x, y,
          dist: Math.sqrt(minDist),
          colony: closestCol,
          phase: rng() * Math.PI * 2,
        });
      }
    }
  }

  slots.sort((a, b) => a.dist - b.dist);
  return slots;
}

/** ドット形状の種類 */
const DOT_SHAPES = ["circle", "diamond"];

/** ウェーブパターン種別 */
const WAVE_PATTERNS = 3;

/**
 * PetriRenderer — 1つのシャーレのCanvas描画を管理する
 */
export class PetriRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this._animationId = null;
    this._currentBacteriaId = null;
    this._colonies = [];
    this._slots = [];
    this._ratio = 0;
    this._waveAngle = 0;
    this._wavePattern = 0;
    this._dotShape = "circle";
  }

  update(dishData, bacteriaData, capacity) {
    this._dishData = dishData;
    this._bacteriaData = bacteriaData;

    if (dishData.bacteriaId !== this._currentBacteriaId) {
      this._currentBacteriaId = dishData.bacteriaId;
      if (dishData.bacteriaId) {
        this._colonies = generateColonies(dishData.bacteriaId, COLONY_COUNT);
        const R = this._getDishRadius();
        const rng = seededRandom(dishData.bacteriaId + "_slots");
        const size = this._getBacteriaSize(bacteriaData);
        const dotSize = size === "L" ? DOT_SIZE * 2 : DOT_SIZE;
        const gap = size === "L" ? DOT_GAP * 1.5 : DOT_GAP;
        this._slots = generateSlots(R, dotSize, gap, this._colonies, rng);
        const waveRng = seededRandom(dishData.bacteriaId + "_wave");
        this._waveAngle = waveRng() * Math.PI * 2;
        this._wavePattern = Math.floor(waveRng() * WAVE_PATTERNS);
        const shapeRng = seededRandom(dishData.bacteriaId + "_shape");
        this._dotShape = DOT_SHAPES[Math.floor(shapeRng() * DOT_SHAPES.length)];
      } else {
        this._colonies = [];
        this._slots = [];
      }
    }

    const cap = capacity || 1;
    this._ratio = bacteriaData ? Math.min(1, dishData.count / cap) : 0;
  }

  _getBacteriaSize(bacteriaData) {
    return bacteriaData?.size || "S";
  }

  start() {
    if (this._animationId !== null) return;
    const loop = () => {
      this._draw();
      this._animationId = requestAnimationFrame(loop);
    };
    this._animationId = requestAnimationFrame(loop);
  }

  stop() {
    if (this._animationId === null) return;
    cancelAnimationFrame(this._animationId);
    this._animationId = null;
  }

  resize(width, height) {
    this.canvas.width = width;
    this.canvas.height = height;
    if (this._currentBacteriaId && this._colonies.length > 0) {
      const R = this._getDishRadius();
      const rng = seededRandom(this._currentBacteriaId + "_slots");
      const size = this._getBacteriaSize(this._bacteriaData);
      const dotSize = size === "L" ? DOT_SIZE * 2 : DOT_SIZE;
      const gap = size === "L" ? DOT_GAP * 1.5 : DOT_GAP;
      this._slots = generateSlots(R, dotSize, gap, this._colonies, rng);
    }
  }

  _getCenter() {
    return { x: this.canvas.width / 2, y: this.canvas.height / 2 };
  }

  _getDishRadius() {
    return Math.min(this.canvas.width, this.canvas.height) / 2 - 4;
  }

  _draw() {
    const { ctx, canvas } = this;
    const center = this._getCenter();
    const R = this._getDishRadius();

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    this._drawBackground(ctx, center, R);

    if (this._ratio > 0 && this._slots.length > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(center.x, center.y, R - 1, 0, Math.PI * 2);
      ctx.clip();

      this._drawDots(ctx, center, R);

      ctx.restore();
    }

    this._drawBorder(ctx, center, R);
  }

  _drawBackground(ctx, center, R) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(center.x, center.y, R, 0, Math.PI * 2);
    const theme = document.documentElement.dataset.theme;
    if (theme === "white") {
      ctx.fillStyle = "rgba(230, 235, 240, 0.5)";
    } else {
      ctx.fillStyle = "rgba(10, 10, 20, 0.45)";
    }
    ctx.fill();
    ctx.restore();
  }

  _drawBorder(ctx, center, R) {
    const theme = document.documentElement.dataset.theme;
    const isLight = theme === "white";

    ctx.beginPath();
    ctx.arc(center.x, center.y, R, 0, Math.PI * 2);
    ctx.strokeStyle = isLight ? "rgba(0, 0, 0, 0.15)" : "rgba(255, 255, 255, 0.25)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(center.x, center.y, R - 3, 0, Math.PI * 2);
    ctx.strokeStyle = isLight ? "rgba(0, 0, 0, 0.05)" : "rgba(255, 255, 255, 0.05)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /**
   * ウェーブの位相をスロット位置から計算する
   */
  _calcWavePhase(slotX, slotY) {
    switch (this._wavePattern) {
      case 0: {
        const waveDirX = Math.cos(this._waveAngle);
        const waveDirY = Math.sin(this._waveAngle);
        return (slotX * waveDirX + slotY * waveDirY) * WAVE_SPATIAL_FREQ;
      }
      case 1: {
        const dist = Math.sqrt(slotX * slotX + slotY * slotY);
        return dist * WAVE_SPATIAL_FREQ;
      }
      case 2: {
        return Math.atan2(slotY, slotX) * 2;
      }
      default:
        return 0;
    }
  }

  /**
   * ピクセルドット描画
   */
  _drawDots(ctx, center, R) {
    const ratio = this._ratio;
    const time = performance.now();
    const color = this._bacteriaData?.color || "#7EC8A0";
    const rgb = hexToNeonRgb(color);
    const size = this._getBacteriaSize(this._bacteriaData);

    const filled = Math.min(this._slots.length, Math.round(this._slots.length * ratio));

    const dotSize = size === "L" ? DOT_SIZE * 2 : DOT_SIZE;
    const halfDot = dotSize / 2;

    const timePhase = (time / WAVE_PERIOD) * Math.PI * 2;
    const wobbleTime = time * EDGE_WOBBLE_SPEED;

    ctx.shadowBlur = 0;

    const theme = document.documentElement.dataset.theme;
    const driftTime = time * COLONY_DRIFT_SPEED;

    // コロニー中心をドリフトさせて距離を再計算（グリッド位置は固定のまま）
    for (let i = 0; i < this._slots.length; i++) {
      const slot = this._slots[i];
      let minDist = Infinity;
      let closestCol = 0;
      for (let ci = 0; ci < this._colonies.length; ci++) {
        const col = this._colonies[ci];
        const cx = col.ox * R + Math.sin(driftTime + col.phaseX) * COLONY_DRIFT_AMPLITUDE;
        const cy = col.oy * R + Math.cos(driftTime * 0.8 + col.phaseY) * COLONY_DRIFT_AMPLITUDE;
        const d = (slot.x - cx) * (slot.x - cx) + (slot.y - cy) * (slot.y - cy);
        if (d < minDist) {
          minDist = d;
          closestCol = ci;
        }
      }
      slot.driftDist = Math.sqrt(minDist);
      slot.colony = closestCol;
    }

    // ドリフト距離でソート（ほぼソート済みなので高速）
    this._slots.sort((a, b) => a.driftDist - b.driftDist);

    for (let k = 0; k < filled; k++) {
      const slot = this._slots[k];

      // ウェーブ明滅
      const spatialPhase = this._calcWavePhase(slot.x, slot.y);
      const wave = Math.sin(timePhase + spatialPhase + slot.phase * 0.3);

      const depthRatio = k / filled;
      // 5段階の濃淡グラデーション（中心→外縁）
      const coreBoost = depthRatio < 0.15 ? 1.0
        : depthRatio < 0.35 ? 0.85
        : depthRatio < 0.55 ? 0.65
        : depthRatio < 0.75 ? 0.48
        : 0.30;

      const alpha = (0.90 + 0.10 * wave) * coreBoost;

      // 輪郭の蠢き
      if (depthRatio > 0.80) {
        const wobble = Math.sin(wobbleTime + slot.phase * 5 + slot.x * 0.1) *
                       Math.cos(wobbleTime * 0.7 + slot.y * 0.08);
        if (wobble < -0.2) continue;
      }

      const finalAlpha = Math.max(0.15, alpha);

      // グリッド位置は固定（ドットは動かない）
      const drawX = center.x + slot.x;
      const drawY = center.y + slot.y;

      ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${finalAlpha})`;

      this._drawDotShape(ctx, drawX, drawY, halfDot, dotSize);
    }

    // 空きスロット
    const emptyAlpha = theme === "white" ? 0.04 : 0.03;
    ctx.fillStyle = theme === "white"
      ? `rgba(0,0,0,${emptyAlpha})`
      : `rgba(255,255,255,${emptyAlpha})`;

    for (let k = filled; k < this._slots.length; k++) {
      const slot = this._slots[k];
      const drawX = center.x + slot.x;
      const drawY = center.y + slot.y;
      ctx.fillRect(drawX - 1, drawY - 1, 2, 2);
    }
  }

  /**
   * ドット形状を描画する（_dotShapeに応じて切り替え）
   */
  _drawDotShape(ctx, x, y, halfDot, dotSize) {
    switch (this._dotShape) {
      case "circle":
        ctx.beginPath();
        ctx.arc(x, y, halfDot, 0, Math.PI * 2);
        ctx.fill();
        break;

      case "diamond":
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-halfDot, -halfDot, dotSize, dotSize);
        ctx.restore();
        break;

      default:
        ctx.beginPath();
        ctx.arc(x, y, halfDot, 0, Math.PI * 2);
        ctx.fill();
        break;
    }
  }
}
