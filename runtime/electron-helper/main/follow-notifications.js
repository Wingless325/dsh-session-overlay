'use strict';

function questionKeys(task) {
  if (!(task?.waitingQuestions > 0)) return [];
  if (Array.isArray(task.waitingQuestionCallIds)) {
    const ids = task.waitingQuestionCallIds.filter((id) => typeof id === 'string' && id.length > 0);
    if (ids.length) return [...new Set(ids)];
  }
  return [String(task.waitingQuestionCallId || (task.runId ?? task.startedAt ?? 'waiting'))];
}

function matchesRun(run, task) {
  if (task.sessionId !== run.sessionId) return false;
  if (run.runId !== undefined && task.runId !== undefined) return task.runId === run.runId;
  if (run.startedAt && task.startedAt) return task.startedAt === run.startedAt;
  return run.runId === undefined;
}

function createFollowNotifications({ readProgress, settings, notify, isMuted = () => false }) {
  let followed;
  let timer;
  let epoch = 0;
  let mode = 'off';
  const notified = new Set();
  let enabledAt = 0;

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
        }
      : undefined;
    if (mode !== 'important') restart();
  }

  function refreshSettings() {
    const next = selectedMode(settings());
    if (next === mode) return;
    mode = next;
    enabledAt = Date.now();
    restart();
  }

  function report(kind, task, approvalId) {
    const current = settings();
    if (selectedMode(current) === 'off' || isMuted(task.sessionId) ||
      ((kind === 'done' || kind === 'error') && task.finishedAt && isMuted(task.sessionId, task.finishedAt))) return false;
    const titles = mode === 'important'
      ? { approval: '待授权', question: '待回答', error: '任务运行失败' }
      : { approval: '关注任务需要授权', done: '关注任务已完成', error: '关注任务运行失败', question: '关注任务需要你回答' };
    const title = titles[kind];
    if (!title) return false;
    const name = String(task.lastUser || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    notify({ title, body: current.privacy ? '' : name || '打开 DeepSeek Harness 查看。' },
      { sessionId: task.sessionId, ...(kind === 'question' ? { question: true } :
        kind === 'approval' ? { approvalId } : { outcomeId: task.outcomeId, phase: kind }) });
    return true;
  }

  function reportOnce(kind, task, id) {
    const key = JSON.stringify([kind, task.sessionId, id]);
    if (notified.has(key)) return;
    // Only remember a successful notification. A muted session must still be
    // able to notify once mute ends.
    if (!report(kind, task, kind === 'approval' ? id : undefined)) return;
    notified.add(key);
    if (notified.size > 1000) notified.delete(notified.values().next().value);
  }

  function reportApprovals(task) {
    for (const approval of task.approvals ?? []) {
      if (typeof approval.id === 'string') reportOnce('approval', task, approval.id);
    }
  }

  function reportImportant(snapshot, results) {
    for (const task of snapshot.tasks) {
      reportApprovals(task);
      for (const question of questionKeys(task)) reportOnce('question', task, question);
    }
    for (const result of results) {
      if (result.phase === 'error' && result.outcomeId && result.finishedAt >= enabledAt) {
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
      const terminal = run.result;
      if (terminal && terminal.finishedAt >= Math.max(run.followedAt, enabledAt) &&
        (terminal.phase === 'done' || terminal.phase === 'error')) {
        reportOnce(terminal.phase, terminal, terminal.outcomeId ?? terminal.finishedAt);
        followed = undefined;
        return;
      }
      // Between turns the task list can omit the run briefly while its terminal
      // record is still propagating. Keep the target through a short grace window.
      if (run.runId === undefined) {
        followed = undefined;
        return;
      }
      run.missingSince ??= Date.now();
      if (Date.now() - run.missingSince > 15_000) followed = undefined;
      return;
    }
    run.missingSince = undefined;
    run.runId ??= active.runId;
    run.startedAt ||= active.startedAt || 0;
    reportApprovals(active);
    for (const question of questionKeys(active)) reportOnce('question', active, question);
  }

  return {
    setTarget,
    refreshSettings,
    dispose() {
      mode = 'off';
      clearTimeout(timer);
      timer = undefined;
      setTarget(null);
    },
  };
}

module.exports = { createFollowNotifications };
