/**
 * audioManager.js — BGM・SE 再生管理
 *
 * 音声ファイルは以下に配置する:
 *   assets/audio/bgm/{key}.mp3   ← BGM（ループ再生）
 *   assets/audio/se/{key}.mp3    ← SE（単発再生）
 *
 * 音声ファイルが存在しない場合は何も起きない（graceful degradation）。
 * ブラウザの自動再生ポリシーにより、最初のユーザー操作以降に再生が有効になる。
 */

class AudioManager {
  constructor() {
    this._bgmVolume = parseFloat(localStorage.getItem("petri_bgmVolume") ?? "0.5");
    this._seVolume  = parseFloat(localStorage.getItem("petri_seVolume")  ?? "0.7");
    this._muted     = localStorage.getItem("petri_audioMuted") === "true";
    this._bgmEl          = null;  // 現在再生中のBGM要素
    this._currentBgmKey  = null;
  }

  // ── BGM ──────────────────────────────────────────

  /**
   * BGMを再生する。すでに同じキーが再生中なら何もしない。
   * @param {string} bgm1  assets/audio/bgm/{key}.mp3 のファイル名部分
   */
  playBgm(bgm1) {
    // すでに再生中なら何もしない（paused=再生失敗時は再試行を許可）
    if (this._currentBgmKey === bgm1 && this._bgmEl && !this._bgmEl.paused) return;
    this.stopBgm();
    const el = new Audio(`assets/audio/bgm/${bgm1}.mp3`);
    el.loop   = true;
    el.volume = this._muted ? 0 : this._bgmVolume;
    this._bgmEl         = el;
    this._currentBgmKey = bgm1;
    // 再生成功時のみキーを確定。失敗時はキーをクリアして次の操作で再試行できるようにする
    el.play().catch(() => { this._currentBgmKey = null; });
  }

  /** BGMを停止する */
  stopBgm() {
    if (!this._bgmEl) return;
    this._bgmEl.pause();
    this._bgmEl         = null;
    this._currentBgmKey = null;
  }

  // ── SE ───────────────────────────────────────────

  /**
   * SEを再生する（同一音の重ね再生を許容）。
   * @param {string} key  assets/audio/se/{key}.mp3 のファイル名部分
   */
  playSe(key) {
    if (this._muted) return;
    const el = new Audio(`assets/audio/se/${key}.mp3`);
    el.volume = this._seVolume;
    el.play().catch(() => {});
  }

  // ── 音量・ミュート制御 ──────────────────────────

  /** BGM音量を設定する（0.0〜1.0） */
  setBgmVolume(v) {
    this._bgmVolume = Math.max(0, Math.min(1, v));
    localStorage.setItem("petri_bgmVolume", this._bgmVolume);
    if (this._bgmEl) this._bgmEl.volume = this._muted ? 0 : this._bgmVolume;
  }

  /** SE音量を設定する（0.0〜1.0） */
  setSeVolume(v) {
    this._seVolume = Math.max(0, Math.min(1, v));
    localStorage.setItem("petri_seVolume", this._seVolume);
  }

  /** ミュート状態を設定する */
  setMuted(muted) {
    this._muted = muted;
    localStorage.setItem("petri_audioMuted", muted);
    if (this._bgmEl) this._bgmEl.volume = muted ? 0 : this._bgmVolume;
  }

  /** ミュートをトグルし、現在のミュート状態を返す */
  toggleMute() {
    this.setMuted(!this._muted);
    return this._muted;
  }

  isMuted()       { return this._muted; }
  getBgmVolume()  { return this._bgmVolume; }
  getSeVolume()   { return this._seVolume; }
}

/** シングルトンインスタンス */
export const audioManager = new AudioManager();
