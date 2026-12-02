'use strict';

function questionKey(task) {
  return task.waitingQuestions > 0 ? (task.waitingQuestionCallId || (task.runId ?? task.startedAt ?? 'waiting')) : undefined;
}

function matchesRun(run, task) {
  if (task.sessionId !== run.sessionId) return false;
  if (run.runId === undefined) return true;
  if (task.runId !== undefined) return task.runId === run.runId;
  return Boolean(run.startedAt && run.startedAt === task.startedAt);
}

function createFollowNotifications({ readProgress, settings, notify, isMuted = () => false }) {
  let followed;
  let timer;
  let epoch = 0;
  let mode = 'off';
  const notified = new Set();
  const importantPauses = [];
  let enabledAt = 0;
  let currentPause;

  function selectedMode(state) {
    return state.notificationMode ?? (state.followNotifications === true ? 'followed' : 'off');
  }

  function tracking() {
    return mode === 'important' || (mode === 'followed' && Boolean(followed));
  }

  function restart() {
    clearTimeout(timer);
    const current = ++epoch;
    if (tracking()) void poll(current, -1);
  }

  function setTarget(task) {
    followed = typeof task?.sessionId === 'string' && task.sessionId.length > 0 && task.sessionId.length <= 160
      ? {
          sessionId: task.sessionId,
          runId: Number.isSafeInteger(task.runId) ? task.runId : undefined,
          startedAt: Number.isFinite(task.startedAt) ? task.startedAt : 0,
          followedAt: Date.now(),
          question: questionKey(task),
          pauses: currentPause ? [currentPause] : [],
        }
      : undefined;
    if (mode !== 'important') restart();
  }

  function refreshSettings() {
    const state = settings();
    const now = Date.now();
    if (state.pauseUntil) {
      if (!currentPause || currentPause.until <= now) {
        currentPause = { from: now, until: state.pauseUntil };
        followed?.pauses.push(currentPause);
        importantPauses.push(currentPause);
      } else currentPause.until = state.pauseUntil;
    } else if (currentPause) {
      currentPause.until = Math.min(currentPause.until, now);
      currentPause = undefined;
    }
    const next = selectedMode(state);
    if (next === mode) return;
    mode = next;
    enabledAt = now;
    importantPauses.splice(0, importantPauses.length, ...(currentPause ? [currentPause] : []));
    restart();
  }

  function report(kind, task, approvalId) {
    const current = settings();
    if (selectedMode(current) === 'off' || current.pauseUntil || isMuted(task.sessionId) ||
      ((kind === 'done' || kind === 'error') && task.finishedAt && isMuted(task.sessionId, task.finishedAt))) return;
    const titles = mode === 'important'
      ? { approval: '待授权', question: '待回答', error: '任务运行失败' }
      : { done: '关注任务已完成', error: '关注任务运行失败', question: '关注任务需要你回答' };
    const title = titles[kind];
    if (!title) return;
    const name = String(task.lastUser || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    notify({ title, body: current.privacy ? '' : name || '打开 DeepSeek Harness 查看。' },
      { sessionId: task.sessionId, ...(kind === 'question' ? { question: true } :
        kind === 'approval' ? { approvalId } : { outcomeId: task.outcomeId, phase: kind }) });
  }

  function wasPaused(time, pauses) {
    return pauses.some(({ from, until }) => time >= from && time < until);
  }

  function reportOnce(kind, task, id) {
    const key = JSON.stringify([kind, task.sessionId, id]);
    if (notified.has(key)) return;
    notified.add(key);
    if (notified.size > 1000) notified.delete(notified.values().next().value);
    report(kind, task, kind === 'approval' ? id : undefined);
  }

  function reportImportant(snapshot, results) {
    for (const task of snapshot.tasks) {
      for (const approval of task.approvals ?? []) {
        if (typeof approval.id === 'string') reportOnce('approval', task, approval.id);
      }
      const question = questionKey(task);
      if (question !== undefined) reportOnce('question', task, question);
    }
    for (const result of results) {
      if (result.phase === 'error' && result.outcomeId && result.finishedAt >= enabledAt && !wasPaused(result.finishedAt, importantPauses)) {
        reportOnce('error', result, result.outcomeId);
      }
    }
  }

  async function poll(current, since) {
    let revision = -1;
    let delay = 150;
    try {
      const snapshot = await readProgress(since);
      if (current !== epoch || !tracking()) return;
      if (!Number.isSafeInteger(snapshot?.revision) || !Array.isArray(snapshot.tasks) || !Array.isArray(snapshot.recent)) {
        throw new Error('invalid progress snapshot');
      }
      revision = snapshot.revision;
      const unread = Array.isArray(snapshot.unread) ? snapshot.unread : [];
      const results = [...snapshot.recent, ...unread];
      if (mode === 'important') reportImportant(snapshot, results);
      else updateFollowed(snapshot, results);
    } catch {
      delay = 1300;
    }
    if (current === epoch && tracking()) timer = setTimeout(() => void poll(current, revision), delay);
  }

  function updateFollowed(snapshot, results) {
    const run = followed;
    const result = results.find((task) => matchesRun(run, task) &&
      (task.runId !== undefined && run.runId !== undefined || task.finishedAt >= (run.startedAt || run.followedAt)));
    const active = snapshot.tasks.find((task) => matchesRun(run, task));
    if (result) run.result = result;
    if (!active) {
      followed = undefined;
      const terminal = run.result;
      if (terminal && terminal.finishedAt >= Math.max(run.followedAt, enabledAt) &&
        !wasPaused(terminal.finishedAt, run.pauses) &&
        (terminal.phase === 'done' || terminal.phase === 'error')) {
        reportOnce(terminal.phase, terminal, terminal.outcomeId ?? terminal.finishedAt);
      }
      return;
    }
    run.runId ??= active.runId;
    run.startedAt ||= active.startedAt || 0;
    const question = questionKey(active);
    if (question !== undefined && question !== run.question) reportOnce('question', active, question);
    run.question = question;
  }

  return { setTarget, refreshSettings, dispose() { mode = 'off'; setTarget(null); } };
}

module.exports = { createFollowNotifications };
