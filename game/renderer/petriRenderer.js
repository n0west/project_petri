/**
 * petriRenderer.js — シャーレ内の菌コロニーをピクセルドットで描画する
 * engine/ には依存しない。描画に必要なデータはすべて引数で受け取る。
 *
 * 方式: グリッド状に配置したドットで菌の増減を表現。
 * コロニー中心から近い順にドットが埋まり、ちらつきアニメで「生きてる感」を出す。
 * 菌のサイズ(S/M/L)で形・大きさが変わる。
 */

/** コロニー数 */
const COLONY_COUNT = 4;

/** ドットサイズ（px） */
const DOT_SIZE = 3;

/** ドット間隔 */
const DOT_GAP = 1.5;

/** コロニーの揺れ速度 */
const SWAY_SPEED = 0.0004;

/** コロニーの揺れ幅（dishRadius比） */
const SWAY_AMOUNT = 0.04;

/** ちらつき速度 */
const FLICKER_SPEED = 0.003;

/**
 * hex色文字列からRGB配列を抽出する
 */
function hexToRgb(hex) {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return [126, 200, 160];
  return [parseInt(result[1], 16), parseInt(result[2], 16), parseInt(result[3], 16)];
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
    });
  }
  return colonies;
}

/**
 * グリッドスロットを生成し、各コロニー中心からの距離でソートする
 * 菌が増えるとき近いスロットから順に埋まる
 */
function generateSlots(R, dotSize, gap, colonies, rng) {
  const step = dotSize + gap;
  const slots = [];
  const innerR = R - dotSize - 2;

  for (let y = -R + dotSize * 2; y < R - dotSize * 2; y += step) {
    for (let x = -R + dotSize * 2; x < R - dotSize * 2; x += step) {
      if (x * x + y * y < innerR * innerR) {
        // 最も近いコロニーとの距離を計算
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
        // 各スロットにランダム位相を付与（ちらつき用）
        slots.push({
          x, y,
          dist: Math.sqrt(minDist),
          colony: closestCol,
          phase: rng() * Math.PI * 2,
        });
      }
    }
  }

  // コロニー中心から近い順にソート
  slots.sort((a, b) => a.dist - b.dist);
  return slots;
}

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
  }

  update(dishData, bacteriaData, capacity) {
    this._dishData = dishData;
    this._bacteriaData = bacteriaData;

    if (dishData.bacteriaId !== this._currentBacteriaId) {
      this._currentBacteriaId = dishData.bacteriaId;
      if (dishData.bacteriaId) {
        this._colonies = generateColonies(dishData.bacteriaId, COLONY_COUNT);
        // スロット生成（コロニー配置が変わったとき）
        const R = this._getDishRadius();
        const rng = seededRandom(dishData.bacteriaId + "_slots");
        const size = this._getBacteriaSize(bacteriaData);
        const dotSize = size === "L" ? DOT_SIZE * 2 : DOT_SIZE;
        const gap = size === "L" ? DOT_GAP * 1.5 : DOT_GAP;
        this._slots = generateSlots(R, dotSize, gap, this._colonies, rng);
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
    // リサイズ時にスロット再生成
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

  /** シャーレ背景（半透明） */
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

  /** シャーレの枠線 */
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
   * ピクセルドット描画
   * ratioに応じてスロットを埋め、ちらつきアニメーションで「生きてる感」を表現
   */
  _drawDots(ctx, center, R) {
    const ratio = this._ratio;
    const time = performance.now();
    const color = this._bacteriaData?.color || "#7EC8A0";
    const rgb = hexToRgb(color);
    const size = this._getBacteriaSize(this._bacteriaData);

    // コロニー位置のゆらぎ（ドット全体には適用せず、描画オフセットとして使う）
    const swayTime = time * SWAY_SPEED;
    const colOffsets = this._colonies.map((_col, ci) => ({
      x: Math.cos(swayTime + ci * 1.3) * R * SWAY_AMOUNT * ratio,
      y: Math.sin(swayTime * 0.7 + ci) * R * SWAY_AMOUNT * ratio,
    }));

    // 埋めるスロット数
    const filled = Math.min(this._slots.length, Math.round(this._slots.length * ratio));

    const dotSize = size === "L" ? DOT_SIZE * 2 : DOT_SIZE;
    const halfDot = dotSize / 2;

    // 活性ドット描画
    for (let k = 0; k < filled; k++) {
      const slot = this._slots[k];
      const offset = colOffsets[slot.colony];

      // ちらつき: パルスで明滅
      const flicker = Math.sin(time * FLICKER_SPEED + slot.phase);
      const alpha = 0.55 + 0.4 * flicker;

      // 外縁のドットほど透明度を下げる（グラデーション感）
      const edgeFade = k < filled * 0.7 ? 1.0 : 1.0 - ((k - filled * 0.7) / (filled * 0.3)) * 0.5;

      const finalAlpha = Math.max(0.1, alpha * edgeFade);

      const drawX = center.x + slot.x + offset.x;
      const drawY = center.y + slot.y + offset.y;

      ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${finalAlpha})`;

      if (size === "S") {
        // 小型: 円ドット
        ctx.beginPath();
        ctx.arc(drawX, drawY, halfDot, 0, Math.PI * 2);
        ctx.fill();
      } else if (size === "M") {
        // 中型: ダイヤ型
        ctx.save();
        ctx.translate(drawX, drawY);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-halfDot, -halfDot, dotSize, dotSize);
        ctx.restore();
      } else {
        // 大型(L): 2x2の四角ドット
        ctx.fillRect(drawX - halfDot, drawY - halfDot, dotSize, dotSize);
      }
    }

    // 空きスロット（非常に薄く表示 — 寒天感）
    const theme = document.documentElement.dataset.theme;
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
}