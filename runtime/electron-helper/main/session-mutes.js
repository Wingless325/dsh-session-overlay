'use strict';

const fs = require('node:fs');
const path = require('node:path');
const MUTE_MS = 30 * 60 * 1000;
const RETAIN_MS = 24 * 60 * 60 * 1000;

function validSession(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 160;
}

function createSessionMutes(userData, now = Date.now) {
  const file = path.join(userData, 'overlay-session-mutes.json');
  let mutes = new Map();
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const record of Array.isArray(saved) ? saved : []) {
      if (!Array.isArray(record)) continue;
      const [id, entries] = record;
      if (!validSession(id)) continue;
      const periods = (Array.isArray(entries) ? entries : [entries]).filter((period) =>
        Number.isSafeInteger(period?.from) && Number.isSafeInteger(period?.until) &&
        period.from <= period.until && period.until > now() - RETAIN_MS);
      if (periods.length) mutes.set(id, periods);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('[DSH 会话浮窗] 读取会话静音设置失败：' + error.message);
  }

  function activeAt(period, time) {
    return time >= period.from && time < period.until;
  }

  function isMuted(id, time = now()) {
    return mutes.get(id)?.some((period) => activeAt(period, time)) ?? false;
  }

  function list() {
    const time = now();
    return Array.from(mutes).flatMap(([id, periods]) => {
      const active = periods.filter((period) => activeAt(period, time));
      return active.length ? [[id, Math.max(...active.map((period) => period.until))]] : [];
    });
  }

  function change(id, muted) {
    if (!validSession(id) || typeof muted !== 'boolean') return { ok: false, message: '会话静音设置无效' };
    const time = now();
    if (isMuted(id, time) === muted) return { ok: true, mutes: list() };
    const next = new Map();
    for (const [sessionId, periods] of mutes) {
      const retained = periods.filter((period) => period.until > time - RETAIN_MS);
      if (retained.length) next.set(sessionId, retained);
    }
    const previous = next.get(id) ?? [];
    next.set(id, muted ? [...previous, { from: time, until: time + MUTE_MS }]
      : previous.map((period) => activeAt(period, time) ? { ...period, until: time } : period));
    try {
      fs.mkdirSync(userData, { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify([...next]), 'utf8');
      fs.renameSync(file + '.tmp', file);
    } catch {
      return { ok: false, message: '无法保存会话静音，请重试' };
    }
    mutes = next;
    return { ok: true, mutes: list() };
  }

  return { isMuted, list, change };
}

module.exports = { createSessionMutes };
