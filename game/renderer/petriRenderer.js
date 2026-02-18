/**
 * petriRenderer.js — シャーレ内の菌コロニーを等高線で描画する
 * engine/ には依存しない。描画に必要なデータはすべて引数で受け取る。
 *
 * 複数コロニーがシャーレ中心から放射状に等高線を広げる。
 * コロニーのフィールドが合算されることで自然に合流する表現。
 *
 * test0.0.9反映時点の状態を再構築。
 */

/** コロニー数 */
const COLONY_COUNT = 4;

/** 等高線の本数 */
const CONTOUR_LINES = 20;

/** 等高線の角度分割数 */
const ANGLE_STEPS = 180;

/** コロニーの揺れ速度 */
const SWAY_SPEED = 0.0004;

/** コロニーの揺れ幅（dishRadius比） */
const SWAY_AMOUNT = 0.06;

/** コア（核）輪郭線の基準半径 */
const CORE_RADIUS = 3;

/** コア輪郭線の角度分割数 */
const CORE_ANGLE_STEPS = 60;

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
    const dist = 0.15 + rng() * 0.3;
    colonies.push({
      ox: Math.cos(angle) * dist,
      oy: Math.sin(angle) * dist,
    });
  }
  return colonies;
}

/**
 * コロニーのフィールド値
 * ローレンツ型 + ガウス型の合成で中心部もしっかり値が出る
 */
function colonyField(px, py, ox, oy, R, ratio) {
  const dx = px - ox;
  const dy = py - oy;
  const distSq = dx * dx + dy * dy;

  // ローレンツ型: 遠方までゆるやかに広がる
  const lorentz = 1 / (1 + distSq / (R * R * 0.18 * ratio * ratio + 1));

  // ガウス型: 中心付近を密に埋める
  // sigmaを広く、強度を高くすることでコアと最内側等高線の間の空洞を防ぐ
  const sigma = R * 0.22 * Math.max(0.3, ratio);
  const gauss = Math.exp(-distSq / (2 * sigma * sigma)) * 0.9;

  return lorentz + gauss;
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
    this._ratio = 0;
  }

  update(dishData, bacteriaData, capacity) {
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

    const cap = capacity || 1;
    this._ratio = bacteriaData ? Math.min(1, dishData.count / cap) : 0;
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

    if (this._ratio > 0 && this._colonies.length > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(center.x, center.y, R - 1, 0, Math.PI * 2);
      ctx.clip();

      this._drawContours(ctx, center, R);
      this._drawColonyCores(ctx, center, R);

      ctx.restore();
    }

    this._drawBorder(ctx, center, R);
  }

  /** シャーレ背景（半透明） */
  _drawBackground(ctx, center, R) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(center.x, center.y, R, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(10, 10, 20, 0.45)";
    ctx.fill();
    ctx.restore();
  }

  /** シャーレの枠線 */
  _drawBorder(ctx, center, R) {
    ctx.beginPath();
    ctx.arc(center.x, center.y, R, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(center.x, center.y, R - 3, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /** コア — 等高線と同じスタイルの揺らぐ輪郭線 */
  _drawColonyCores(ctx, center, R) {
    const ratio = this._ratio;
    const time = performance.now() * SWAY_SPEED;
    const color = this._bacteriaData?.color || "#7EC8A0";
    const rgb = hexToRgb(color);

    for (let ci = 0; ci < this._colonies.length; ci++) {
      const col = this._colonies[ci];
      const ox = center.x + col.ox * R + Math.cos(time + ci * 1.3) * R * SWAY_AMOUNT * ratio;
      const oy = center.y + col.oy * R + Math.sin(time * 0.7 + ci) * R * SWAY_AMOUNT * ratio;

      // CORE_RADIUSを基準に角度ごとに揺らいだ閉じた輪郭線を描く
      ctx.beginPath();
      for (let ai = 0; ai <= CORE_ANGLE_STEPS; ai++) {
        const angle = (ai / CORE_ANGLE_STEPS) * Math.PI * 2;
        // 揺らぎ: timeで動き、コロニーごとに異なるパターン
        const wobble = Math.sin(angle * 3 + time * 2 + ci * 2.0) * 0.3
                     + Math.cos(angle * 5 - time * 1.5 + ci * 1.3) * 0.2;
        const r = CORE_RADIUS * (1 + wobble);
        const px = ox + Math.cos(angle) * r;
        const py = oy + Math.sin(angle) * r;
        if (ai === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.9)`;
      ctx.lineWidth = 1.8;
      ctx.shadowBlur = 6;
      ctx.shadowColor = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.4)`;
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
  }

  /**
   * 等高線描画 — シャーレ中心から放射状にスキャン
   *
   * 全角度について、シャーレ中心から外向きに進みながら
   * 全コロニーの合算フィールドがthresholdを超える最遠点を見つけ、
   * その軌跡を線として描画する。
   */
  _drawContours(ctx, center, R) {
    const ratio = this._ratio;
    const time = performance.now() * SWAY_SPEED;
    const color = this._bacteriaData?.color || "#7EC8A0";
    const rgb = hexToRgb(color);

    for (let li = 0; li < CONTOUR_LINES; li++) {
      const threshold = (li + 1) / (CONTOUR_LINES + 1);
      if (threshold > ratio + 0.05) continue;

      const alpha = Math.max(0, Math.min(1, (ratio - threshold + 0.05) / 0.15));

      ctx.beginPath();
      let first = true;

      for (let i = 0; i <= ANGLE_STEPS; i++) {
        const angle = (i / ANGLE_STEPS) * Math.PI * 2;
        let maxField = 0;

        for (let ci = 0; ci < this._colonies.length; ci++) {
          const col = this._colonies[ci];
          const ox = col.ox * R + Math.cos(time + ci * 1.3) * R * SWAY_AMOUNT * ratio;
          const oy = col.oy * R + Math.sin(time * 0.7 + ci) * R * SWAY_AMOUNT * ratio;

          for (let rr = 5; rr < R - 5; rr += 2) {
            const px = Math.cos(angle) * rr;
            const py = Math.sin(angle) * rr;
            const field = colonyField(px, py, ox, oy, R, ratio);
            if (field > threshold) maxField = Math.max(maxField, rr);
          }
        }

        if (maxField < 5) continue;

        const px = center.x + Math.cos(angle) * maxField;
        const py = center.y + Math.sin(angle) * maxField;
        if (first) {
          ctx.moveTo(px, py);
          first = false;
        } else {
          ctx.lineTo(px, py);
        }
      }

      const col = rgb;
      ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha * 0.8})`;
      ctx.lineWidth = 1.8;
      ctx.shadowBlur = 6;
      ctx.shadowColor = `rgba(${col[0]},${col[1]},${col[2]},0.4)`;
      ctx.stroke();
    }

    // 薄い塗り（全体のグロー）
    const maxR = R * Math.sqrt(ratio) * 0.92;
    if (maxR > 5) {
      const grad = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, maxR);
      grad.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.10)`);
      grad.addColorStop(0.5, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.06)`);
      grad.addColorStop(1, `rgba(0,0,0,0)`);
      ctx.beginPath();
      ctx.arc(center.x, center.y, maxR, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
    }

    ctx.shadowBlur = 0;
  }
}