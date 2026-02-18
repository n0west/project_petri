/**
 * petriRenderer.js — シャーレ内の菌コロニーを等高線で描画する
 * engine/ には依存しない。描画に必要なデータはすべて引数で受け取る。
 *
 * 各コロニーから年輪状に等高線が広がり、隣接コロニーと接触すると
 * 自然に合流する（油が合体するような）表現。
 * コアドットは描画せず、最小の状態でも揺らいだ1本の輪から始まる。
 */

/** コロニー数 */
const COLONY_COUNT = 1;

/** 各コロニー等高線の角度分割数（大きいほど滑らか） */
const ANGLE_STEPS = 120;

/** コロニーの揺れ速度 */
const SWAY_SPEED = 0.0004;

/** コロニーの揺れ幅（dishRadius比） */
const SWAY_AMOUNT = 0.04;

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
 * 幾何学的な半径ノイズ — 等高線の半径をオフセットして揺らぎを作る
 * 低次の波2つだけで構成し、幾何学的で規則的なパターンを生む
 *
 * 調整ガイド:
 *   - 第1項の 3.0 → 波の山の数（大きい=細かい凹凸、小さい=ゆったりした凹凸）
 *   - 第2項の 5.0 → 第2波の山の数
 *   - 0.5 / 0.35 → 各波の振幅比率（合計≈1.0に近いほど揺れが大きい）
 *   - li * 0.7 → 線ごとのパターンずれ（大きいほど隣の線と形が異なる）
 *
 * @param {number} angle - 現在の角度
 * @param {number} li - 等高線インデックス（線ごとに異なるパターン）
 * @param {number} seed - 時間やコロニー固有のシード
 * @returns {number} 揺らぎ値（概ね -0.85 ~ 0.85）
 */
function radiusNoise(angle, li, seed) {
  const s = seed * 0.1;
  const a = angle + li * 0.7;
  return Math.sin(a * 3.0 + s) * 0.5
       + Math.cos(a * 5.0 + s * 0.6 + li * 0.4) * 0.35;
}

/**
 * 個体数から表示する等高線の本数を算出する
 *   count > 0     : 常に最低1本
 *   100〜1000     : 100ごとに+1本（最大+10本 = 計11本 @1000）
 *   1000〜10000   : 1000ごとに+1本（最大+9本 = 計20本 @10000）
 *   10000〜       : 20本で打ち止め
 */
function calcVisibleLines(count) {
  if (count <= 0) return 0;
  let lines = 1;
  if (count >= 100) lines += Math.min(10, Math.floor(count / 100));
  if (count > 1000) lines += Math.min(9, Math.floor((count - 1000) / 1000));
  return lines;
}

/** 線数の上限（sigmaスケーリングの基準にも使う） */
const MAX_VISIBLE_LINES = 20;

/**
 * 菌IDからコロニーの配置位置を生成する（決定的）
 * シャーレ全域に散らばる（離れ小島OK）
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
      noiseSeed: rng() * 1000,
    });
  }
  return colonies;
}

/**
 * 単一コロニーのフィールド値（ガウス）
 * コロニー中心で1.0、距離に応じて減衰
 */
function singleColonyField(distSq, sigma) {
  return Math.exp(-distSq / (2 * sigma * sigma));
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
    this._count = 0;
  }

  update(dishData, bacteriaData, _capacity) {
    this._dishData = dishData;
    this._bacteriaData = bacteriaData;

    if (dishData.bacteriaId !== this._currentBacteriaId) {
      this._currentBacteriaId = dishData.bacteriaId;
      if (dishData.bacteriaId) {
        this._colonies = generateColonies(dishData.bacteriaId, COLONY_COUNT);
      } else {
        this._colonies = [];
      }
    }

    // 個体数をそのまま保持（線の本数計算に使う）
    this._count = dishData.count || 0;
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

    if (this._count > 0 && this._colonies.length > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(center.x, center.y, R - 1, 0, Math.PI * 2);
      ctx.clip();

      this._drawContours(ctx, center, R);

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
   * 等高線描画
   *
   * 線の本数は個体数(count)で直接決まる:
   *   >0 → 1本,  100ごとに+1,  1000ごとに+1
   * sigmaは線の本数に比例して広がる。
   */
  _drawContours(ctx, center, R) {
    const count = this._count;
    const time = performance.now() * SWAY_SPEED;
    const color = this._bacteriaData?.color || "#7EC8A0";
    const rgb = hexToRgb(color);

    const visibleLines = calcVisibleLines(count);
    if (visibleLines <= 0) return;

    // sigma: 線の本数に応じてコロニーの広がりを制御
    // 1本の時は小さく、MAX_VISIBLE_LINES本で広域まで
    const progress = visibleLines / MAX_VISIBLE_LINES;
    const sigma = R * (0.08 + 0.38 * progress);

    // 半径ノイズの振幅（px単位）
    const noiseAmplitude = R * (0.03 + 0.08 * progress);

    // ノイズがゆっくり変化するためのタイムシード
    const noiseSeed = time * 0.3;

    // 現在のコロニー位置を計算
    const colPositions = this._colonies.map((col, ci) => ({
      x: col.ox * R + Math.cos(time + ci * 1.3) * R * SWAY_AMOUNT * progress,
      y: col.oy * R + Math.sin(time * 0.7 + ci) * R * SWAY_AMOUNT * progress,
      ns: col.noiseSeed,
    }));

    for (let li = 0; li < visibleLines; li++) {
      // threshold: visibleLinesに対して均等に分配
      // 内側(li=0)=高い値（中心付近の小さな輪）
      // 外側(li=大)=低い値（大きな輪）
      const threshold = 1.0 - (li + 1) / (visibleLines + 1);

      // 内側の線ほど明るく、外側ほど暗め
      const brightness = 1.0 - (li / Math.max(1, visibleLines)) * 0.35;
      const r = Math.min(255, Math.round(rgb[0] * brightness));
      const g = Math.min(255, Math.round(rgb[1] * brightness));
      const b = Math.min(255, Math.round(rgb[2] * brightness));

      ctx.beginPath();
      let hasPath = false;

      for (let ci = 0; ci < colPositions.length; ci++) {
        const cp = colPositions[ci];
        let first = true;

        for (let ai = 0; ai <= ANGLE_STEPS; ai++) {
          const angle = (ai / ANGLE_STEPS) * Math.PI * 2;

          // コロニー中心から外向きにスキャンして境界を見つける
          let contourR = -1;
          const maxScan = R * 0.95;

          for (let rr = 1; rr < maxScan; rr += 2) {
            const px = cp.x + Math.cos(angle) * rr;
            const py = cp.y + Math.sin(angle) * rr;

            if (px * px + py * py > (R - 3) * (R - 3)) break;

            let field = 0;
            for (let cj = 0; cj < colPositions.length; cj++) {
              const dx = px - colPositions[cj].x;
              const dy = py - colPositions[cj].y;
              field += singleColonyField(dx * dx + dy * dy, sigma);
            }

            if (field < threshold) {
              contourR = rr;
              break;
            }
          }

          if (contourR < 1) {
            first = true;
            continue;
          }

          // 半径にノイズオフセットを加えて揺らぎを作る
          const noiseOffset = radiusNoise(angle, li, noiseSeed + cp.ns) * noiseAmplitude;
          const finalR = Math.max(1, contourR + noiseOffset);

          const drawX = center.x + cp.x + Math.cos(angle) * finalR;
          const drawY = center.y + cp.y + Math.sin(angle) * finalR;

          if (first) {
            ctx.moveTo(drawX, drawY);
            first = false;
            hasPath = true;
          } else {
            ctx.lineTo(drawX, drawY);
          }
        }
      }

      if (hasPath) {
        ctx.strokeStyle = `rgba(${r},${g},${b},0.65)`;
        ctx.lineWidth = 1.5;
        ctx.shadowBlur = 4;
        ctx.shadowColor = `rgba(${r},${g},${b},0.3)`;
        ctx.stroke();
      }
    }

    ctx.shadowBlur = 0;
  }
}