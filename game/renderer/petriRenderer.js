/**
 * petriRenderer.js — シャーレ内の菌コロニーをピクセルドットで描画する
 * engine/ には依存しない。描画に必要なデータはすべて引数で受け取る。
 *
 * 方式: グリッド状に配置した固定ドットで菌の増減を表現。
 * コロニー中心から近い順にドットが埋まる。
 * ゆったりしたウェーブ明滅 + グロー + 新陳代謝で「生きてる感」を出す。
 * 菌のサイズ(S/M/L)で形・大きさが変わる。
 */

/** コロニー数 */
const COLONY_COUNT = 1;

/** ドットサイズ（px） */
const DOT_SIZE = 3;

/** ドット間隔 */
const DOT_GAP = 1.5;

/**
 * ウェーブ明滅の周期（ms）
 * 引きで見たときにウェーブが流れるように見せる
 */
const WAVE_PERIOD = 4000;

/**
 * ウェーブの空間周波数（px単位の波長の逆数）
 * 値が小さいほどウェーブが広く、大きいほど細かい波
 */
const WAVE_SPATIAL_FREQ = 0.03;

/** 新陳代謝: ドットが消灯する確率（毎フレーム、1ドットあたり） */
const METABOLISM_OFF_CHANCE = 0.0003;

/** 新陳代謝: 消灯したドットが再点灯するまでの時間(ms) */
const METABOLISM_RECOVERY_MS = 2000;

/**
 * hex色文字列からRGB配列を抽出する
 * ドット描画で映えるよう明度を少し引き上げる
 */
function hexToRgb(hex) {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return [140, 220, 175];
  return [
    Math.min(255, Math.round(parseInt(result[1], 16) * 1.1 + 15)),
    Math.min(255, Math.round(parseInt(result[2], 16) * 1.1 + 15)),
    Math.min(255, Math.round(parseInt(result[3], 16) * 1.1 + 15)),
  ];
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
          offUntil: 0,   // 新陳代謝で消灯中の復帰時刻（0=点灯中）
        });
      }
    }
  }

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
    this._waveAngle = 0;  // 菌ごとのウェーブ方向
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
        // 菌IDからウェーブの流れる方向を決定的に生成
        const waveRng = seededRandom(dishData.bacteriaId + "_wave");
        this._waveAngle = waveRng() * Math.PI * 2;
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
   * - ウェーブ明滅: 位置ベースの波が3〜4秒かけてゆっくり流れる
   * - グロー: ドットにshadowBlurで発光感
   * - 新陳代謝: ランダムでドットが消灯→しばらく後に再点灯
   */
  _drawDots(ctx, center, R) {
    const ratio = this._ratio;
    const time = performance.now();
    const color = this._bacteriaData?.color || "#7EC8A0";
    const rgb = hexToRgb(color);
    const size = this._getBacteriaSize(this._bacteriaData);

    const filled = Math.min(this._slots.length, Math.round(this._slots.length * ratio));

    const dotSize = size === "L" ? DOT_SIZE * 2 : DOT_SIZE;
    const halfDot = dotSize / 2;

    // ウェーブの方向ベクトル（菌ごとに異なる）
    const waveDirX = Math.cos(this._waveAngle);
    const waveDirY = Math.sin(this._waveAngle);

    // 時間に基づくウェーブ位相
    const timePhase = (time / WAVE_PERIOD) * Math.PI * 2;

    // グロー設定
    ctx.shadowColor = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.6)`;

    for (let k = 0; k < filled; k++) {
      const slot = this._slots[k];

      // 新陳代謝: 消灯中はスキップ
      if (slot.offUntil > time) continue;

      // 新陳代謝: ランダムで消灯させる（増殖より遥かに遅い頻度）
      if (slot.offUntil === 0 && Math.random() < METABOLISM_OFF_CHANCE) {
        slot.offUntil = time + METABOLISM_RECOVERY_MS * (0.5 + Math.random());
        continue;
      }
      // 消灯からの復帰
      if (slot.offUntil > 0 && slot.offUntil <= time) {
        slot.offUntil = 0;
      }

      // ウェーブ明滅: スロット位置をウェーブ方向に射影して位相を計算
      const spatialPhase = (slot.x * waveDirX + slot.y * waveDirY) * WAVE_SPATIAL_FREQ;
      const wave = Math.sin(timePhase + spatialPhase + slot.phase * 0.3);
      // 明滅は穏やか (0.65 〜 0.95)
      const alpha = 0.80 + 0.15 * wave;

      // 外縁フェード
      const edgeFade = k < filled * 0.75 ? 1.0 : 1.0 - ((k - filled * 0.75) / (filled * 0.25)) * 0.3;
      const finalAlpha = Math.max(0.25, alpha * edgeFade);

      const drawX = center.x + slot.x;
      const drawY = center.y + slot.y;

      ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${finalAlpha})`;
      // グロー: コア付近のドットはより強く光る
      ctx.shadowBlur = k < filled * 0.3 ? 4 : 2;

      if (size === "S") {
        ctx.beginPath();
        ctx.arc(drawX, drawY, halfDot, 0, Math.PI * 2);
        ctx.fill();
      } else if (size === "M") {
        ctx.save();
        ctx.translate(drawX, drawY);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-halfDot, -halfDot, dotSize, dotSize);
        ctx.restore();
      } else {
        ctx.fillRect(drawX - halfDot, drawY - halfDot, dotSize, dotSize);
      }
    }

    // グローをリセット
    ctx.shadowBlur = 0;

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
