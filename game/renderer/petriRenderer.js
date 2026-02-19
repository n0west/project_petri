/**
 * petriRenderer.js — シャーレ内の菌コロニーをピクセルドットで描画する
 * engine/ には依存しない。描画に必要なデータはすべて引数で受け取る。
 *
 * 方式: グリッド状に配置した固定ドットで菌の増減を表現。
 * コロニー中心から近い順にドットが埋まる。
 * ウェーブ明滅(3パターン) + 蛍光グロー + 集中穴あき新陳代謝 + 輪郭蠢き。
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

/** 新陳代謝: 穴の発生間隔(ms) */
const HOLE_INTERVAL = 10000;

/** 新陳代謝: 穴の拡大にかかる時間(ms) */
const HOLE_EXPAND_MS = 4000;

/** 新陳代謝: 穴の修復にかかる時間(ms) */
const HOLE_RECOVER_MS = 4000;

/** 新陳代謝: 穴の最大半径(グリッドステップ数) */
const HOLE_MAX_RADIUS = 5;

/** 輪郭の蠢き速度 */
const EDGE_WOBBLE_SPEED = 0.0006;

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

  // 最大チャンネルを255に近づけ、差を強調→蛍光感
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

/**
 * ウェーブパターン種別
 * 0: 直線波（方向ベクトル沿い）
 * 1: 放射状（シャーレ中心からの距離）
 * 2: 円状（シャーレ中心からの角度）
 */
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
    // 新陳代謝: 穴のリスト [{x, y, startTime}]
    this._holes = [];
    this._lastHoleTime = 0;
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
        this._holes = [];
        this._lastHoleTime = 0;
      } else {
        this._colonies = [];
        this._slots = [];
        this._holes = [];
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
   * 新陳代謝の穴を更新する
   * 約10秒おきにランダムな位置に穴を生成
   */
  _updateHoles(time, filled) {
    // 新しい穴の生成
    if (filled > 20 && time - this._lastHoleTime > HOLE_INTERVAL) {
      // 穴の中心はfilled範囲内のランダムなスロット
      const holeIndex = Math.floor(Math.random() * filled * 0.8);
      const slot = this._slots[holeIndex];
      if (slot) {
        this._holes.push({ x: slot.x, y: slot.y, startTime: time });
        this._lastHoleTime = time;
      }
    }

    // 寿命切れの穴を除去（拡大+修復の合計時間を超えたもの）
    const totalLife = HOLE_EXPAND_MS + HOLE_RECOVER_MS;
    this._holes = this._holes.filter(h => time - h.startTime < totalLife);
  }

  /**
   * あるスロットが穴の影響を受けているか判定する
   * 返り値: 0.0(完全消灯) 〜 1.0(影響なし)
   */
  _getHoleEffect(slotX, slotY, time) {
    const step = DOT_SIZE + DOT_GAP;
    const maxPixelR = HOLE_MAX_RADIUS * step;
    let effect = 1.0;

    for (let i = 0; i < this._holes.length; i++) {
      const hole = this._holes[i];
      const elapsed = time - hole.startTime;

      const dx = slotX - hole.x;
      const dy = slotY - hole.y;
      const dist = Math.sqrt(dx * dx + dy * dy);

      let holeRadius;

      if (elapsed < HOLE_EXPAND_MS) {
        // 拡大フェーズ: 中心から外側へジリジリ広がる
        const expandProgress = elapsed / HOLE_EXPAND_MS;
        holeRadius = maxPixelR * expandProgress;
      } else {
        // 修復フェーズ: 外側から中心へ埋まっていく
        const recoverProgress = (elapsed - HOLE_EXPAND_MS) / HOLE_RECOVER_MS;
        holeRadius = maxPixelR;
        // 修復は外縁から始まる
        const recoverRadius = maxPixelR * (1.0 - recoverProgress);
        if (dist > recoverRadius) {
          // このドットは既に修復済み
          continue;
        }
      }

      if (dist < holeRadius) {
        effect = Math.min(effect, 0.0);
      }
    }

    return effect;
  }

  /**
   * ウェーブの位相をスロット位置から計算する
   * 菌ごとに異なるパターン(直線波/放射状/円状)
   */
  _calcWavePhase(slotX, slotY) {
    switch (this._wavePattern) {
      case 0: {
        // 直線波
        const waveDirX = Math.cos(this._waveAngle);
        const waveDirY = Math.sin(this._waveAngle);
        return (slotX * waveDirX + slotY * waveDirY) * WAVE_SPATIAL_FREQ;
      }
      case 1: {
        // 放射状: 中心からの距離
        const dist = Math.sqrt(slotX * slotX + slotY * slotY);
        return dist * WAVE_SPATIAL_FREQ;
      }
      case 2: {
        // 円状: 中心からの角度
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

    // 時間に基づくウェーブ位相
    const timePhase = (time / WAVE_PERIOD) * Math.PI * 2;

    // 輪郭蠢き用の時間
    const wobbleTime = time * EDGE_WOBBLE_SPEED;

    // 新陳代謝の穴を更新
    this._updateHoles(time, filled);

    // グロー設定（蛍光色を強めに）
    ctx.shadowColor = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.8)`;

    for (let k = 0; k < filled; k++) {
      const slot = this._slots[k];

      // 新陳代謝: 穴の影響チェック
      const holeEffect = this._getHoleEffect(slot.x, slot.y, time);
      if (holeEffect <= 0) continue;

      // ウェーブ明滅
      const spatialPhase = this._calcWavePhase(slot.x, slot.y);
      const wave = Math.sin(timePhase + spatialPhase + slot.phase * 0.3);

      // コア↔外縁の濃淡差を強調
      const depthRatio = k / filled;
      const coreBoost = depthRatio < 0.3 ? 1.0 : (depthRatio < 0.6 ? 0.85 : 0.65);

      // 明滅の振幅
      const alpha = (0.75 + 0.2 * wave) * coreBoost;

      // 輪郭の蠢き: 外縁のドット（80%〜100%）をノイズで点滅
      if (depthRatio > 0.80) {
        const wobble = Math.sin(wobbleTime + slot.phase * 5 + slot.x * 0.1) *
                       Math.cos(wobbleTime * 0.7 + slot.y * 0.08);
        // wobble が負のとき一定確率で非表示（輪郭がうねる効果）
        if (wobble < -0.2) continue;
      }

      const finalAlpha = Math.max(0.15, alpha);

      const drawX = center.x + slot.x;
      const drawY = center.y + slot.y;

      ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${finalAlpha})`;
      // グロー: コア付近はより強く光る
      ctx.shadowBlur = depthRatio < 0.3 ? 6 : (depthRatio < 0.6 ? 3 : 1);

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

    // グローリセット
    ctx.shadowBlur = 0;

    // 空きスロット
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
