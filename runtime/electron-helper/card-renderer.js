'use strict';

const bridge = window.cardBridge;
const sessionsNode = document.getElementById('sessions');
const transcript = document.getElementById('transcript');
const messages = document.getElementById('messages');
const draft = document.getElementById('draft');
const send = document.getElementById('send');
const status = document.getElementById('status');
const targetLabel = document.getElementById('target');
const modelTrigger = document.getElementById('model-trigger');
const modelLabel = document.getElementById('model-label');
const modelPicker = document.getElementById('model-picker');
const modelOptions = document.getElementById('model-options');
const modelMessage = document.getElementById('model-message');
const modelApply = document.getElementById('model-apply');
const modelSupported =
  typeof bridge.model === 'function' && typeof bridge.models === 'function' && typeof bridge.selectModel === 'function';
modelTrigger.hidden = !modelSupported;
const approval = document.getElementById('approval');
const progressCard = document.getElementById('progress-card');
const progressPhase = document.getElementById('progress-phase');
const progressElapsed = document.getElementById('progress-elapsed');
const progressDetail = document.getElementById('progress-detail');
const progressTask = document.getElementById('progress-task');
const progressTitle = document.getElementById('progress-title');
const progressOther = document.getElementById('progress-other');
const progressReview = document.getElementById('progress-review');
const progressAlerts = document.getElementById('progress-alerts');
const progressList = document.getElementById('progress-list');
const progressRows = document.getElementById('progress-list-rows');
const compactSupported = typeof bridge.progress === 'function' && typeof bridge.setExpanded === 'function';
const phases = {
  idle: '就绪',
  thinking: '思考中',
  working: '处理中',
  replying: '正在回复',
  waiting: '等待处理',
  done: '已完成',
  error: '运行出错',
};

const drafts = new Map();
const submissions = new Map();
const thoughtExpanded = new Set();
const dismissedTabs = new Set();
try {
  const saved = JSON.parse(localStorage.getItem('dsh-card-dismissed-tabs') || '[]');
  if (Array.isArray(saved)) for (const id of saved) if (typeof id === 'string') dismissedTabs.add(id);
} catch {
  // Closing tabs still works for this window when local storage is unavailable.
}
let lastDesktopSession;
let sessions = [];
let sessionId = '';
let revision = -1;
let requestEpoch = 0;
let refreshTimer;
let pollTimer;
let phase = 'idle';
let visible = Boolean(!bridge.onVisibility && !document.hidden);
let manualSelection = false;
let connected = false;
let reading = false;
let displayedApprovals = '';
let selectedModel;
let lastUsedModel;
let modelChoices = [];
let modelReadSerial = 0;
let modelReading = '';
let modelPickerSession = '';
let modelCatalogSerial = 0;
let modelSwitchSession = '';
let expanded = !compactSupported;
let changingMode = false;
let progressRevision = -1;
let currentProgress = null;
let progressConnected = false;
let disconnectedAt = 0;
let pinnedProgressSession;
let displayedProgressTask;
let listOpen = false;
let listChanging = false;
let listSignature = '';
let progressActionError;
const seenFailures = new Set();
let pendingFailureReview;
let progressClock;
document.body.dataset.mode = expanded ? 'expanded' : 'compact';

function node(tag, css, text) {
  const value = document.createElement(tag);
  if (css) value.className = css;
  if (text) value.textContent = text;
  return value;
}

function sessionTitle(session) {
  return session.lastUser || '会话 ' + session.id.slice(-6);
}

function submission(id) {
  if (!submissions.has(id)) submissions.set(id, { queued: new Set(), observed: new Map() });
  return submissions.get(id);
}

function draftValue(id) {
  if (!id) return '';
  if (!drafts.has(id)) {
    try {
      drafts.set(id, localStorage.getItem('dsh-card-draft:' + id) || '');
    } catch {
      drafts.set(id, '');
    }
  }
  return drafts.get(id);
}

function saveDraft(id, text) {
  if (!id) return;
  drafts.set(id, text);
  try {
    if (text) localStorage.setItem('dsh-card-draft:' + id, text);
    else localStorage.removeItem('dsh-card-draft:' + id);
  } catch {
    // Keep the current draft available in memory if local storage is unavailable.
  }
}

function setStatus(text, isError = false) {
  status.textContent = text;
  status.dataset.error = String(isError);
}

function updateStatus() {
  if (!sessionId) {
    setStatus(sessions.length ? '请选择要继续的会话' : connected ? '暂无会话' : '正在连接');
    return;
  }
  const state = submission(sessionId);
  if (state.error) setStatus(state.error, true);
  else if (state.sending) setStatus('正在提交');
  else if (reading) setStatus('正在读取会话');
  else if (phase === 'error') setStatus(phases.error, true);
  else {
    const queue = state.queued.size ? '已排队 ' + state.queued.size + ' 条' : '';
    setStatus([['idle', 'done'].includes(phase) && queue ? '' : phases[phase], queue].filter(Boolean).join(' · '));
  }
}

function sameModel(left, right) {
  return Boolean(left && right && left.provider === right.provider && left.model === right.model);
}

function getModelName(model) {
  return modelChoices.find((choice) => sameModel(choice, model))?.name || model?.model || '';
}

function updateModelTrigger(session) {
  if (!modelSupported) return;
  modelTrigger.disabled = !session || Boolean(modelSwitchSession) || submission(sessionId).sending;
  modelLabel.textContent =
    modelSwitchSession === sessionId && sessionId ? '正在切换' : getModelName(selectedModel) || '选择模型';
  const running = ['thinking', 'working', 'replying', 'waiting'].includes(phase);
  modelTrigger.title =
    running && lastUsedModel && selectedModel && !sameModel(lastUsedModel, selectedModel)
      ? '本轮最近使用 ' + getModelName(lastUsedModel) + '，后续使用 ' + getModelName(selectedModel)
      : '切换会话模型';
}

async function refreshCurrentModel(id) {
  if (!modelSupported || !id || modelReading === id || modelSwitchSession === id) return;
  const serial = ++modelReadSerial;
  modelReading = id;
  try {
    const result = await bridge.model(id);
    if (serial !== modelReadSerial || id !== sessionId || result?.ok !== true) return;
    selectedModel = result.selected;
    lastUsedModel = result.lastUsed;
    updateModelTrigger(sessions.find((item) => item.id === id));
    if (modelPicker.open) updateModelPickerControls();
  } catch {
    // The next session refresh retries after the host reconnects.
  } finally {
    if (serial === modelReadSerial) modelReading = '';
  }
}

function setModelMessage(text, error = false) {
  modelMessage.textContent = text;
  modelMessage.dataset.error = String(error);
}

function pickerChoice() {
  return modelOptions.value ? modelChoices[Number(modelOptions.value)] : undefined;
}

function updateModelPickerControls() {
  const choice = pickerChoice();
  modelOptions.disabled = !modelChoices.length || Boolean(modelSwitchSession);
  modelApply.disabled = !choice || sameModel(choice, selectedModel) || Boolean(modelSwitchSession);
  modelApply.textContent = modelSwitchSession ? '正在切换' : '切换';
}

function closeModelPicker() {
  modelPickerSession = '';
  modelCatalogSerial += 1;
  if (modelPicker.open) modelPicker.close();
}

async function openModelPicker() {
  if (!modelSupported || !sessionId || modelTrigger.disabled || modelPicker.open) return;
  const id = sessionId;
  modelPickerSession = id;
  const serial = ++modelCatalogSerial;
  modelOptions.replaceChildren();
  modelOptions.disabled = true;
  modelApply.disabled = true;
  setModelMessage('正在读取可用模型…');
  modelPicker.showModal();
  try {
    const result = await bridge.models();
    if (serial !== modelCatalogSerial || id !== modelPickerSession || !modelPicker.open) return;
    if (!result?.ok) throw new Error(result?.message || '无法读取模型列表');
    const groups = document.createDocumentFragment();
    modelChoices = [];
    for (const provider of result.groups || []) {
      const group = node('optgroup');
      group.label = provider.name || provider.id;
      for (const model of provider.models) {
        const id = String(modelChoices.length);
        const choice = {
          model: model.id,
          name: model.name || model.id,
          provider: provider.id,
          reasoningEffort: model.defaultEffort,
        };
        modelChoices.push(choice);
        const option = node('option', '', choice.name);
        option.value = id;
        if (sameModel(choice, selectedModel)) option.selected = true;
        group.append(option);
      }
      groups.append(group);
    }
    modelOptions.replaceChildren(groups);
    const current = modelChoices.findIndex((item) => sameModel(item, selectedModel));
    modelOptions.selectedIndex = current;
    setModelMessage(
      modelChoices.length === 0 ? '暂无可选模型' : result.unavailable ? result.unavailable + ' 个服务商暂不可用' : '',
    );
    updateModelPickerControls();
    updateModelTrigger(sessions.find((item) => item.id === id));
    if (modelChoices.length) modelOptions.focus();
  } catch (error) {
    if (serial === modelCatalogSerial && modelPicker.open) setModelMessage(error.message || '无法读取模型列表', true);
  }
}

async function applyModelChoice() {
  const id = modelPickerSession;
  const choice = pickerChoice();
  if (!id || id !== sessionId || !modelPicker.open || modelApply.disabled || !choice || modelSwitchSession) return;
  modelSwitchSession = id;
  modelReadSerial += 1;
  modelReading = '';
  updateComposer();
  updateModelPickerControls();
  setModelMessage('正在切换模型…');
  try {
    const result = await bridge.selectModel({
      sessionId: id,
      provider: choice.provider,
      model: choice.model,
      reasoningEffort: choice.reasoningEffort,
    });
    if (!result?.ok) throw new Error(result?.message || '切换失败，请重试');
    if (id === sessionId) {
      selectedModel = result.selected;
      modelReadSerial += 1;
      modelReading = '';
    }
    if (id === modelPickerSession) closeModelPicker();
  } catch (error) {
    if (id === modelPickerSession) setModelMessage(error.message || '切换失败，请重试', true);
  } finally {
    modelSwitchSession = '';
    updateComposer();
    if (modelPicker.open) updateModelPickerControls();
  }
}

function updateComposer() {
  const selected = sessions.find((session) => session.id === sessionId);
  draft.disabled = !selected;
  draft.placeholder = selected ? '继续这段对话…' : '选择会话以继续对话';
  targetLabel.textContent = selected ? '发送到 ' + sessionTitle(selected) : '请选择会话';
  targetLabel.title = targetLabel.textContent;
  const sending = selected && submission(sessionId).sending;
  send.disabled = !selected || sending || modelSwitchSession === sessionId || !draft.value.trim();
  send.firstChild.textContent = sending ? '提交中 ' : '发送 ';
  updateModelTrigger(selected);
  updateStatus();
}

function showEmpty(text) {
  messages.replaceChildren(node('p', 'empty', text));
}

function renderSessions() {
  if (!sessionsNode) return;
  const focused = document.activeElement?.dataset;
  const list = document.createDocumentFragment();
  for (const session of sessions) {
    const tab = node('div', 'session-tab');
    const button = node('button', 'session');
    const dot = node('span', 'dot');
    dot.dataset.phase = session.phase;
    dot.setAttribute('aria-hidden', 'true');
    const title = sessionTitle(session);
    button.append(dot, node('span', '', title));
    button.dataset.session = session.id;
    button.title = title;
    const selected = session.id === sessionId;
    button.setAttribute('aria-current', String(selected));
    tab.classList.toggle('is-selected', selected);
    const close = node('button', 'tab-close', '×');
    close.type = 'button';
    close.dataset.dismissSession = session.id;
    close.title = '关闭浮窗标签';
    close.setAttribute('aria-label', '关闭标签 ' + title);
    tab.append(button, close);
    list.append(tab);
  }
  sessionsNode.replaceChildren(list);
  if (focused?.session || focused?.dismissSession) {
    Array.from(sessionsNode.querySelectorAll('button'))
      .find((el) =>
        focused.session ? el.dataset.session === focused.session : el.dataset.dismissSession === focused.dismissSession,
      )
      ?.focus({ preventScroll: true });
  }
}

function inlineText(text, limit) {
  const line = String(text || '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(line);
  return chars.length > limit ? chars.slice(0, limit).join('') + '…' : line;
}

function toolLine(frame, withPrefix) {
  const entry = node('div', frame.ok === false ? 'tool-line failed' : 'tool-line');
  entry.append(
    node('span', 'marker', frame.ok === true ? '✓' : frame.ok === false ? '×' : '·'),
    node('span', '', (withPrefix === false ? '' : '工具调用 · ') + frame.text),
  );
  return entry;
}

function displayFrames(frames, stream, subagents) {
  const display = [];
  for (const frame of frames) {
    // 过程 + 对话都展示：用户消息、助手回复是会话上下文，缺了会显得不完整。
    if (!frame.text && frame.kind !== 'tools') continue;
    const previous = display[display.length - 1];
    if (frame.kind === 'tool' && frame.ok !== false) {
      if (previous?.kind === 'tools') previous.tools.push(frame);
      else display.push({ id: frame.id + ':group', kind: 'tools', tools: [frame] });
    } else display.push(frame);
  }
  if (stream && stream.text && stream.text.trim()) {
    display.push({ id: 'stream', kind: 'assistant', text: stream.text });
  }
  if (subagents.length) display.push({ id: 'subagents', kind: 'subagents', subagents });
  return display;
}

function createFrame(frame) {
  const expandable = ['reasoning', 'tools', 'subagents'].includes(frame.kind);
  const entry = node(expandable ? 'details' : 'article', 'frame ' + frame.kind);
  entry.dataset.frame = frame.id;
  if (expandable) {
    const key = sessionId + '/' + frame.id;
    entry.open = thoughtExpanded.has(key);
    entry.addEventListener('toggle', () => {
      if (entry.open) thoughtExpanded.add(key);
      else thoughtExpanded.delete(key);
    });
  }
  return entry;
}

const subagentStatuses = {
  created: '已创建',
  running: '运行中',
  done: '已完成',
  stopped: '已停止',
  error: '未完成',
};

function subagentRow(agent) {
  const row = node('div', 'subagent-row');
  const label = node('span', 'subagent-label', agent.label);
  label.title = agent.label;
  const state = node('span', 'subagent-state', subagentStatuses[agent.status]);
  state.dataset.state = agent.status;
  row.append(label, state);
  return row;
}

function updateFrame(entry, frame) {
  const signature = JSON.stringify(frame);
  if (entry.dataset.signature === signature) return;
  entry.dataset.signature = signature;
  if (frame.kind === 'subagents') {
    const running = frame.subagents.filter((agent) => agent.status === 'running').length;
    const summary = node('summary', '', frame.subagents.length + ' 个子代理');
    if (running) summary.append(node('span', 'subagent-count', ' · ' + running + ' 个运行中'));
    entry.replaceChildren(summary, ...frame.subagents.map(subagentRow));
  } else if (frame.kind === 'tools') {
    entry.replaceChildren(
      node('summary', '', frame.tools.length + ' 项工具调用'),
      ...frame.tools.map((item) => toolLine(item, true)),
    );
  } else if (frame.kind === 'tool') {
    entry.replaceChildren(toolLine(frame, true));
  } else if (frame.kind === 'reasoning') {
    entry.replaceChildren(node('summary', '', '思考 · ' + inlineText(frame.text, 56)), node('p', '', frame.text));
  } else if (frame.kind === 'assistant') {
    const content = node('div', 'markdown');
    renderCardMarkdown(content, frame.text);
    entry.replaceChildren(node('span', 'frame-label', 'DeepSeek'), content);
  } else if (frame.kind === 'question') {
    entry.classList.add('question');
    entry.replaceChildren(node('span', 'frame-label', '问'), node('p', '', frame.text));
  } else {
    const text = node('p', '', frame.text);
    if (frame.kind === 'user') entry.replaceChildren(node('span', 'frame-label', '你'), text);
    else entry.replaceChildren(text);
  }
}

function renderFrames(frames, stream, subagents) {
  const display = displayFrames(frames, stream, subagents);
  if (!display.length) {
    showEmpty('这段会话还没有消息。');
    return;
  }
  const offset = transcript.scrollTop;
  const follow = transcript.scrollHeight - transcript.clientHeight - offset < 28;
  const top = transcript.getBoundingClientRect().top;
  const existing = Array.from(messages.children);
  const anchor = follow ? null : existing.find((el) => el.dataset.frame && el.getBoundingClientRect().bottom > top);
  const anchorTop = anchor?.getBoundingClientRect().top;
  const nodes = new Map(existing.map((el) => [el.dataset.frame, el]));
  let cursor = messages.firstElementChild;
  for (const frame of display) {
    const key = String(frame.id);
    const entry = nodes.get(key) || createFrame(frame);
    nodes.delete(key);
    updateFrame(entry, frame);
    if (entry !== cursor) messages.insertBefore(entry, cursor);
    cursor = entry.nextElementSibling;
  }
  for (const obsolete of nodes.values()) obsolete.remove();
  if (follow) transcript.scrollTop = transcript.scrollHeight;
  else if (anchor?.isConnected) transcript.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
  else transcript.scrollTop = offset;
}

function renderApprovals(items) {
  const signature = JSON.stringify(items);
  if (displayedApprovals === signature) return;
  displayedApprovals = signature;
  approval.hidden = !items.length;
  approval.replaceChildren(
    ...items.map((item) => {
      const row = node('div', 'approval-row');
      const text = node('span', '', '等待授权 · ' + item.label);
      text.title = item.label;
      const button = node('button', '', '去 DSH 处理');
      button.type = 'button';
      button.addEventListener('click', () => openHost(item.id));
      row.append(text, button);
      return row;
    }),
  );
}

function applySnapshot(snapshot) {
  if (snapshot.revision === revision) return;
  revision = snapshot.revision;
  phase = snapshot.phase;
  const state = submission(sessionId);
  state.observed = new Map(snapshot.submissions || []);
  for (const id of state.queued) {
    const outcome = state.observed.get(id);
    if (outcome === 'started' || outcome === 'discarded') state.queued.delete(id);
    if (outcome === 'discarded') state.error = '排队消息已取消';
  }
  renderApprovals(snapshot.approvals || []);
  renderFrames(snapshot.frames || [], snapshot.stream, snapshot.subagents || []);
  const current = sessions.find((session) => session.id === sessionId);
  if (current && current.phase !== phase) {
    current.phase = phase;
    renderSessions();
  }
  updateComposer();
}

function saveDismissedTabs() {
  try {
    localStorage.setItem('dsh-card-dismissed-tabs', JSON.stringify([...dismissedTabs].slice(-250)));
  } catch {
    // The in-memory choices remain available.
  }
}

function dismissTab(id) {
  const index = sessions.findIndex((item) => item.id === id);
  if (index < 0) return;
  dismissedTabs.add(id);
  saveDismissedTabs();
  manualSelection = true;
  sessions = sessions.filter((item) => item.id !== id);
  renderSessions();
  if (sessionId === id) {
    const following = sessions[Math.min(index, sessions.length - 1)];
    // Closing a tab should not redirect an unsent message to a different session.
    selectSession('');
    if (following) {
      Array.from(sessionsNode?.querySelectorAll('[data-session]') ?? [])
        .find((tab) => tab.dataset.session === following.id)
        ?.focus({ preventScroll: true });
    }
  }
}

async function refreshSessions(epoch) {
  try {
    const result = await bridge.sessions(manualSelection && sessionId ? sessionId : undefined);
    if (epoch !== requestEpoch) return;
    connected = Boolean(result.connected);
    const desktopChanged = lastDesktopSession !== result.currentSessionId;
    lastDesktopSession = result.currentSessionId;
    if (desktopChanged && result.currentSessionId && dismissedTabs.delete(result.currentSessionId)) saveDismissedTabs();
    const available = result.sessions ?? [];
    const next = available.filter((item) => !dismissedTabs.has(item.id));
    const desktopId = next.some((item) => item.id === result.currentSessionId) ? result.currentSessionId : '';
    if (JSON.stringify(next) !== JSON.stringify(sessions)) {
      sessions = next;
      renderSessions();
    }
    if (sessionId && !next.some((item) => item.id === sessionId)) {
      selectSession(manualSelection ? '' : desktopId);
    } else if (!manualSelection && sessionId !== desktopId) {
      selectSession(desktopId);
    } else if (!sessionId) {
      showEmpty(sessions.length ? '请选择一条会话继续。' : '暂无会话。可返回主窗口开始对话。');
    }
    updateComposer();
    if (epoch === requestEpoch && sessionId) void refreshCurrentModel(sessionId);
  } catch {
    if (epoch === requestEpoch && !sessionId) {
      showEmpty('正在重连 DeepSeek Harness…');
      setStatus('连接中断，正在重试', true);
    }
  } finally {
    if (epoch === requestEpoch && visible) {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void refreshSessions(epoch), sessionId ? 4500 : 1200);
    }
  }
}

async function watchSession(epoch, id, readHistory) {
  try {
    const next = readHistory ? await bridge.history(id) : await bridge.state(id, revision);
    if (epoch !== requestEpoch) return;
    if (next.ok === false || !Array.isArray(next.frames) || (next.sessionId && next.sessionId !== id)) {
      void refreshSessions(epoch);
      throw new Error(next.message || '会话读取失败');
    }
    reading = false;
    applySnapshot(next);
    if (readHistory) {
      transcript.scrollTop = transcript.scrollHeight;
      if (pendingFailureReview?.sessionId === id) {
        seenFailures.add(pendingFailureReview.key);
        pendingFailureReview = undefined;
      }
    }
    if (visible) pollTimer = setTimeout(() => void watchSession(epoch, id, false), 60);
  } catch {
    if (epoch !== requestEpoch) return;
    if (!submission(id).sending) setStatus('会话读取中断，正在重试', true);
    if (visible) pollTimer = setTimeout(() => void watchSession(epoch, id, readHistory), 1300);
  }
}

function elapsedText(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return seconds + '秒';
  return minutes + '分' + (seconds % 60 ? ' ' + (seconds % 60) + '秒' : '');
}

function taskKey(task) {
  return task.outcomeId || (task.finishedAt ? task.sessionId + ':' + task.finishedAt : task.sessionId);
}

function taskApprovals(task) {
  return task?.approvals ?? (task?.approval ? [task.approval] : []);
}

function taskPhase(task) {
  if (task.phase === 'idle' && task.finishedAt) return '已停止';
  return phases[task.phase] || '处理中';
}

function progressTasks(now) {
  const last = currentProgress?.task;
  const tasks = currentProgress?.tasks ?? (last && !last.finishedAt ? [last] : []);
  const recent = (currentProgress?.recent ?? (last?.finishedAt ? [last] : [])).filter(
    (task) => now - task.finishedAt < 18_000 && (task.phase !== 'error' || !seenFailures.has(taskKey(task))),
  );
  const failures = (currentProgress?.failures ?? []).filter((task) => !seenFailures.has(taskKey(task)));
  const live = tasks.find((task) => task.sessionId === pinnedProgressSession);
  const preferred = tasks.find((task) => task.sessionId === currentProgress?.preferredSessionId);
  const task = live ?? preferred ?? tasks[0] ?? recent[0] ?? null;
  pinnedProgressSession = task && !task.finishedAt ? task.sessionId : undefined;
  return { task, tasks, recent, failures };
}

function renderProgressList(tasks) {
  if (!listOpen) return;
  const signature = JSON.stringify([
    Boolean(disconnectedAt),
    tasks.map((task) => [
      taskKey(task),
      task.lastUser,
      task.phase,
      taskApprovals(task).map(({ id, label }) => [id, label]),
    ]),
  ]);
  if (signature === listSignature) return;
  listSignature = signature;
  const focused = document.activeElement?.dataset.progressRow;
  if (!tasks.length) {
    progressRows.replaceChildren(node('li', 'progress-list-empty', '暂无其他任务'));
    return;
  }
  progressRows.replaceChildren(
    ...tasks.map((task) => {
      const row = node('li');
      const taskLine = node('div', 'progress-list-line');
      const open = node('button', 'progress-row-target');
      open.type = 'button';
      open.dataset.progressRow = taskKey(task);
      const title = node('span', 'progress-row-title', sessionTitle({ id: task.sessionId, lastUser: task.lastUser }));
      title.title = title.textContent;
      const phase = node('span', 'progress-row-phase', taskPhase(task));
      phase.dataset.phase = task.phase;
      open.append(title, phase);
      open.addEventListener('click', () => void changeMode(true, task));
      taskLine.append(open);
      if (task.phase === 'error' && task.finishedAt) {
        const clear = node('button', 'progress-row-clear', '清除提醒');
        clear.type = 'button';
        clear.setAttribute('aria-label', '清除失败提醒 ' + title.textContent);
        clear.addEventListener('click', () => {
          seenFailures.add(taskKey(task));
          renderProgress();
        });
        taskLine.append(clear);
      }
      row.append(taskLine);
      for (const request of taskApprovals(task)) {
        const approvalLine = node('div', 'progress-list-approval');
        const label = node('span', 'progress-row-title', request.label || '需要授权');
        label.title = label.textContent;
        const review = node('button', 'progress-row-review', '去 DSH 处理');
        review.type = 'button';
        review.disabled = Boolean(disconnectedAt);
        review.dataset.progressRow = taskKey(task) + ':approval:' + request.id;
        review.setAttribute('aria-label', '去 DSH 处理 ' + label.textContent);
        review.addEventListener('click', () => openProgressApproval(task, request));
        approvalLine.append(label, review);
        row.append(approvalLine);
      }
      return row;
    }),
  );
  if (focused)
    Array.from(progressRows.querySelectorAll('button'))
      .find((button) => button.dataset.progressRow === focused)
      ?.focus({ preventScroll: true });
}

function renderProgress() {
  const now = Date.now();
  const { task, tasks, recent, failures } = progressTasks(now);
  displayedProgressTask = task;
  progressCard.dataset.phase = disconnectedAt ? 'offline' : task?.phase || 'idle';
  const phaseText = disconnectedAt ? '正在重连' : task ? taskPhase(task) : progressConnected ? '空闲' : '正在连接';
  if (progressPhase.textContent !== phaseText) progressPhase.textContent = phaseText;
  progressElapsed.textContent = task?.startedAt
    ? elapsedText((task.finishedAt || disconnectedAt || now) - task.startedAt)
    : '';
  const primaryApprovals = taskApprovals(task);
  progressReview.hidden = primaryApprovals.length !== 1 || Boolean(disconnectedAt);
  progressTitle.textContent = task ? sessionTitle({ id: task.sessionId, lastUser: task.lastUser }) : '';
  progressTitle.title = progressTitle.textContent;
  const activeIds = new Set(tasks.map((item) => item.sessionId));
  const others = [
    ...tasks,
    ...recent.filter((item) => item.phase !== 'error' && !activeIds.has(item.sessionId)),
  ].filter((item) => !task || taskKey(item) !== taskKey(task));
  const waiting = tasks.filter((item) => taskApprovals(item).length);
  const approvalCount = waiting.reduce((count, item) => count + taskApprovals(item).length, 0);
  const hiddenApprovals = waiting.filter((item) => item.sessionId !== task?.sessionId || primaryApprovals.length !== 1);
  const cautions = [
    hiddenApprovals.length ? approvalCount + ' 条待授权' : '',
    failures.length ? failures.length + ' 失败' : '',
  ].filter(Boolean);
  progressOther.hidden = others.length === 0;
  progressOther.textContent = others.length ? '另 ' + others.length + ' 项' : '';
  progressAlerts.hidden = cautions.length === 0;
  progressAlerts.textContent = cautions.join(' · ');
  progressTask.hidden = !task && progressOther.hidden && progressAlerts.hidden;
  renderProgressList([
    ...new Map(
      [...failures, ...hiddenApprovals, ...others, ...(task ? [task] : [])].map((item) => [taskKey(item), item]),
    ).values(),
  ]);
  let detail = progressConnected ? '等待新任务' : '连接 DeepSeek Harness';
  if (task) {
    const agents = task.activeAgents ? task.activeAgents + ' 个子代理运行中' : '';
    if (primaryApprovals.length > 1) detail = primaryApprovals.length + ' 条待授权，点开查看';
    else if (primaryApprovals.length) detail = primaryApprovals[0].label || '需要你确认后继续';
    else if (task.phase === 'thinking') detail = agents || '正在分析任务';
    else if (task.phase === 'replying') detail = '正在生成回复';
    else if (task.phase === 'working')
      detail =
        task.activeTool ||
        agents ||
        (task.finishedTools ? '已处理 ' + task.finishedTools + ' 项工具调用' : '正在推进任务');
    else detail = task.phase === 'error' ? '展开查看任务详情' : task.phase === 'done' ? '可展开查看结果' : '任务已停止';
  }
  if (disconnectedAt) detail = '连接中断，正在重试';
  else if (progressActionError) detail = progressActionError;
  progressDetail.textContent = detail;
  progressDetail.title = detail;
}

async function watchProgress(epoch) {
  let delay = 1300;
  try {
    const snapshot = await bridge.progress(progressRevision);
    if (epoch !== requestEpoch) return;
    if (!Number.isFinite(snapshot?.revision)) throw new Error('invalid progress response');
    currentProgress = snapshot;
    const failureKeys = new Set((snapshot.failures || []).map(taskKey));
    for (const key of seenFailures) if (!failureKeys.has(key)) seenFailures.delete(key);
    progressConnected = true;
    disconnectedAt = 0;
    progressActionError = undefined;
    progressRevision = snapshot.revision;
    delay = 110;
  } catch {
    if (epoch !== requestEpoch) return;
    disconnectedAt ||= Date.now();
  }
  renderProgress();
  if (visible && !expanded) pollTimer = setTimeout(() => void watchProgress(epoch), delay);
}

function applyListState(open) {
  listOpen = open;
  progressList.hidden = !open;
  document.body.dataset.progressList = open ? 'open' : 'closed';
  progressOther.setAttribute('aria-expanded', String(open));
  progressAlerts.setAttribute('aria-expanded', String(open));
  if (!open) listSignature = '';
}

async function toggleProgressList(open) {
  if (listChanging || expanded || typeof bridge.setProgressList !== 'function') return;
  listChanging = true;
  try {
    applyListState(await bridge.setProgressList(open));
    renderProgress();
    if (listOpen) document.getElementById('progress-list-close').focus({ preventScroll: true });
  } catch {
    progressActionError = '无法打开任务列表';
    renderProgress();
  } finally {
    listChanging = false;
  }
}

async function openProgressApproval(task, request) {
  if (disconnectedAt || !task || !request) return;
  try {
    const result = await bridge.openHost({ sessionId: task.sessionId, approvalId: request.id });
    if (result?.ok === false) throw new Error(result.message);
  } catch (error) {
    progressActionError = error.message || '无法打开授权请求';
    renderProgress();
  }
}

async function changeMode(next, task = displayedProgressTask) {
  if (changingMode || listChanging || !compactSupported || expanded === next) return;
  changingMode = true;
  try {
    expanded = await bridge.setExpanded(next);
    document.body.dataset.mode = expanded ? 'expanded' : 'compact';
    if (!expanded) closeModelPicker();
    pendingFailureReview = undefined;
    if (expanded) {
      applyListState(false);
      const taskId = task?.sessionId || '';
      manualSelection = Boolean(taskId);
      if (task?.phase === 'error' && task.finishedAt) {
        pendingFailureReview = { sessionId: taskId, key: taskKey(task) };
      }
      if (taskId && dismissedTabs.delete(taskId)) saveDismissedTabs();
      if (taskId !== sessionId) {
        selectSession(taskId);
        return;
      }
    }
    restart();
  } catch {
    if (expanded) setStatus('切换窗口失败', true);
    else {
      progressActionError = '无法展开会话';
      renderProgress();
    }
  } finally {
    changingMode = false;
  }
}

function restart() {
  requestEpoch += 1;
  clearTimeout(refreshTimer);
  clearTimeout(pollTimer);
  clearInterval(progressClock);
  if (!visible) return;
  const epoch = requestEpoch;
  if (!expanded) {
    progressRevision = -1;
    renderProgress();
    progressClock = setInterval(renderProgress, 1000);
    void watchProgress(epoch);
    return;
  }
  void refreshSessions(epoch);
  if (sessionId) void watchSession(epoch, sessionId, revision < 0 || pendingFailureReview?.sessionId === sessionId);
}

function selectSession(id) {
  if (id === sessionId) return;
  closeModelPicker();
  modelReadSerial += 1;
  modelReading = '';
  selectedModel = undefined;
  lastUsedModel = undefined;
  if (pendingFailureReview?.sessionId !== id) pendingFailureReview = undefined;
  sessionId = id;
  revision = -1;
  phase = 'idle';
  reading = Boolean(id);
  draft.value = draftValue(id);
  renderApprovals([]);
  showEmpty(id ? '正在读取会话…' : '请选择一条会话继续。');
  updateComposer();
  renderSessions();
  sessionsNode?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  restart();
}

function acceptSubmission(id, state, requestId, original) {
  state.retry = undefined;
  const outcome = state.observed.get(requestId);
  if (!outcome || outcome === 'queued') state.queued.add(requestId);
  if (outcome === 'discarded') state.error = '排队消息已取消';
  if (draftValue(id) === original) {
    saveDraft(id, '');
    if (sessionId === id) draft.value = '';
  }
}

async function submit(event) {
  event.preventDefault();
  const text = draft.value.trim();
  if (!text || !sessionId || modelSwitchSession === sessionId || !sessions.some((item) => item.id === sessionId))
    return;
  const id = sessionId;
  const state = submission(id);
  if (state.sending) return;
  const original = draft.value;
  saveDraft(id, original);
  const requestId = state.retry?.text === text ? state.retry.requestId : crypto.randomUUID();
  state.retry = { text, requestId };
  state.error = undefined;
  state.sending = true;
  updateComposer();
  try {
    const result = await bridge.send({ sessionId: id, text, requestId });
    if (result.ok || ['started', 'queued'].includes(state.observed.get(requestId)))
      acceptSubmission(id, state, requestId, original);
    else state.error = result.message || '发送失败';
  } catch {
    if (['started', 'queued'].includes(state.observed.get(requestId))) acceptSubmission(id, state, requestId, original);
    else state.error = '发送结果未确认，可以重试';
  } finally {
    state.sending = false;
    updateComposer();
  }
}

function openHost(approvalId) {
  const target = sessionId ? { sessionId, approvalId } : undefined;
  void bridge
    .openHost(target)
    .then((result) => {
      if (result?.ok === false) setStatus(result.message || '无法定位授权请求', true);
    })
    .catch(() => setStatus('无法唤起 DSH 主窗口', true));
}

function visibility(next) {
  if (visible === next) return;
  visible = next;
  if (!visible) {
    pendingFailureReview = undefined;
    closeModelPicker();
  }
  if (visible) {
    if (compactSupported) {
      expanded = false;
      document.body.dataset.mode = 'compact';
      currentProgress = null;
      pinnedProgressSession = undefined;
      displayedProgressTask = null;
      progressConnected = false;
      disconnectedAt = 0;
      progressActionError = undefined;
      applyListState(false);
    }
    manualSelection = false;
    lastDesktopSession = undefined;
    if (sessionId) {
      selectSession('');
      return;
    }
  }
  restart();
}

sessionsNode?.addEventListener('click', (event) => {
  const close = event.target.closest('[data-dismiss-session]');
  if (close) {
    dismissTab(close.dataset.dismissSession);
    return;
  }
  const target = event.target.closest('[data-session]');
  if (!target) return;
  manualSelection = true;
  selectSession(target.dataset.session);
});
sessionsNode?.addEventListener(
  'wheel',
  (event) => {
    if (!event.deltaX && sessionsNode && sessionsNode.scrollWidth > sessionsNode.clientWidth) {
      event.preventDefault();
      sessionsNode.scrollLeft += event.deltaY;
    }
  },
  { passive: false },
);
document.getElementById('composer').addEventListener('submit', submit);
modelTrigger.addEventListener('click', () => void openModelPicker());
document.getElementById('model-close').addEventListener('click', closeModelPicker);
modelPicker.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeModelPicker();
});
modelOptions.addEventListener('change', updateModelPickerControls);
modelOptions.addEventListener('dblclick', () => void applyModelChoice());
modelOptions.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void applyModelChoice();
  }
});
modelApply.addEventListener('click', () => void applyModelChoice());
draft.addEventListener('input', () => {
  if (sessionId) {
    submission(sessionId).error = undefined;
    saveDraft(sessionId, draft.value);
  }
  updateComposer();
});
draft.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    document.getElementById('composer').requestSubmit();
  }
});
document.getElementById('open').addEventListener('click', () => openHost());
document.getElementById('expand').addEventListener('click', () => void changeMode(true));
document.getElementById('collapse').addEventListener('click', () => void changeMode(false));
document.getElementById('compact-close').addEventListener('click', () => void bridge.dismiss());
progressReview.addEventListener('click', () => {
  const requests = taskApprovals(displayedProgressTask);
  if (requests.length === 1) void openProgressApproval(displayedProgressTask, requests[0]);
});
progressOther.addEventListener('click', () => void toggleProgressList(!listOpen));
progressAlerts.addEventListener('click', () => void toggleProgressList(!listOpen));
document.getElementById('progress-list-close').addEventListener('click', () => void toggleProgressList(false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && listOpen) void toggleProgressList(false);
});
document.getElementById('close').addEventListener('click', () => void bridge.dismiss());
if (bridge.onVisibility) bridge.onVisibility(visibility);
else document.addEventListener('visibilitychange', () => visibility(!document.hidden));
// 点击穿透：窗口默认整窗不接收鼠标，指针落在可交互区域（[data-hit]）时才接管。
let interactiveOn = false;
let pointerInside = false;
let pointerX = 0;
let pointerY = 0;
let dragActive = false;
// 透明无框窗在 Windows 上没有系统级缩放边框，这里自己做边缘拖拽缩放。
let resizeEdge = '';
const RESIZE_EDGE = 7;
const RESIZE_CURSORS = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };
function edgeAtViewport(x, y) {
  const width = window.innerWidth;
  const height = window.innerHeight;
  let edge = '';
  if (x <= RESIZE_EDGE) edge += 'w';
  if (x >= width - 1 - RESIZE_EDGE) edge += 'e';
  if (y <= RESIZE_EDGE) edge += 'n';
  if (y >= height - 1 - RESIZE_EDGE) edge += 's';
  return edge;
}
function updateResizeCursor(edge) {
  document.body.style.cursor = edge ? RESIZE_CURSORS[edge] || 'default' : '';
}
function stopResize() {
  if (!resizeEdge) return;
  resizeEdge = '';
  if (typeof bridge.cardResizeEnd === 'function') bridge.cardResizeEnd();
}
function hitTest() {
  if (!pointerInside) return false;
  const element = document.elementFromPoint(pointerX, pointerY);
  return Boolean(element && element.closest('[data-hit]'));
}
function refreshInteractive() {
  if (dragActive) return;
  const next = hitTest();
  if (next === interactiveOn) return;
  interactiveOn = next;
  if (typeof bridge.setInteractive === 'function') bridge.setInteractive(next);
}
document.addEventListener(
  'pointermove',
  (event) => {
    pointerInside = true;
    pointerX = event.clientX;
    pointerY = event.clientY;
    if (resizeEdge) {
      if (typeof bridge.cardResizeMove === 'function') bridge.cardResizeMove(event.screenX, event.screenY);
      return;
    }
    updateResizeCursor(edgeAtViewport(event.clientX, event.clientY));
    refreshInteractive();
  },
  true,
);
document.addEventListener('pointerdown', () => refreshInteractive(), true);
// 自定义拖动：不依赖 -webkit-app-region（它在透明置顶窗 + 忽略鼠标的组合下会失效）。
// 用屏幕坐标发给主进程移动窗口，pointermove 捕获阶段持续跟随。
const DRAG_INTERACTIVE = 'button, a, input, textarea, select, [role="button"], [data-session], [data-dismiss-session]';
function dragZone(target) {
  if (!target || !target.closest) return false;
  if (target.closest(DRAG_INTERACTIVE)) return false;
  return Boolean(target.closest('.titlebar, .progress-card'));
}
document.addEventListener(
  'pointerdown',
  (event) => {
    if (event.button !== 0) return;
    let edge = edgeAtViewport(event.clientX, event.clientY);
    // 标题栏/进度卡优先当作拖动区：只有贴左/右边 4px 才让位给缩放，
    // 上边缘（n/ne/nw）在标题栏内一律不缩放，否则用户想拖窗口会变成改大小。
    if (dragZone(event.target) && edge) {
      const nearSide = event.clientX <= 4 || event.clientX >= window.innerWidth - 5;
      if (edge.includes('n') || !nearSide) edge = '';
    }
    if (edge) {
      resizeEdge = edge;
      try { document.documentElement.setPointerCapture(event.pointerId); } catch (e) {}
      interactiveOn = true;
      if (typeof bridge.setInteractive === 'function') bridge.setInteractive(true);
      if (typeof bridge.cardResizeStart === 'function') bridge.cardResizeStart(edge, event.screenX, event.screenY);
      event.preventDefault();
      return;
    }
    if (!dragZone(event.target)) return;
    dragActive = true;
    try { document.documentElement.setPointerCapture(event.pointerId); } catch (e) {}
    interactiveOn = true;
    if (typeof bridge.setInteractive === 'function') bridge.setInteractive(true);
    if (typeof bridge.cardDragStart === 'function') bridge.cardDragStart(event.screenX, event.screenY);
    event.preventDefault();
  },
  true,
);
window.addEventListener(
  'pointermove',
  (event) => {
    if (!dragActive) return;
    if (typeof bridge.cardDragMove === 'function') bridge.cardDragMove(event.screenX, event.screenY);
  },
  true,
);
function stopDrag() {
  if (!dragActive) return;
  dragActive = false;
  if (typeof bridge.cardDragEnd === 'function') bridge.cardDragEnd();
}
window.addEventListener(
  'pointerup',
  (event) => {
    try { document.documentElement.releasePointerCapture(event.pointerId); } catch (e) {}
    stopResize();
    stopDrag();
  },
  true,
);
// 窗口在指针下被 setBounds 改尺寸时 Chromium 可能发 pointercancel；这里不中断，
// 只等 pointerup（已做 pointer capture），否则缩放/拖动只能走几像素。
window.addEventListener('pointercancel', () => {}, true);
window.addEventListener('blur', () => { stopResize(); stopDrag(); }, true);
document.addEventListener(
  'pointerleave',
  () => {
    pointerInside = false;
    refreshInteractive();
  },
  true,
);
window.addEventListener('scroll', () => refreshInteractive(), true);
window.addEventListener('blur', () => {
  pointerInside = false;
  refreshInteractive();
});
showEmpty('正在连接 DeepSeek Harness…');
restart();
