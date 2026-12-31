'use strict';

const bridge = window.cardBridge;
const sessionsNode = document.getElementById('sessions');
const stopTurn = document.getElementById('stop-turn');
const interactionOpen = document.getElementById('interaction-open');
const desktopStatus = document.getElementById('desktop-status');
const outcomeDialog = document.getElementById('outcome-dialog');
const outcomeTitle = document.getElementById('outcome-title');
const outcomeContent = document.getElementById('outcome-content');
const interactionDialog = document.getElementById('interaction-dialog');
const interactionTitle = document.getElementById('interaction-title');
const interactionForm = document.getElementById('interaction-form');
const interactionContent = document.getElementById('interaction-content');
const interactionStatus = document.getElementById('interaction-status');
const interactionActions = document.getElementById('interaction-actions');
const transcript = document.getElementById('transcript');
const messages = document.getElementById('messages');
const historyControls = document.getElementById('history-controls');
const loadOlder = document.getElementById('load-older');
const historyStatus = document.getElementById('history-status');
const latestControls = document.getElementById('latest-controls');
const jumpLatest = document.getElementById('jump-latest');
const queueOpen = document.getElementById('queue-open');
const queueDialog = document.getElementById('queue-dialog');
const queueItems = document.getElementById('queue-items');
const queueStatus = document.getElementById('queue-status');
const draft = document.getElementById('draft');
const composer = document.getElementById('composer');
const send = document.getElementById('send');
const newSessionButton = document.getElementById('new-session');
const pickFilesButton = document.getElementById('pick-files');
const draftFiles = document.getElementById('draft-files');
const status = document.getElementById('status');
const sessionSwitchError = document.getElementById('session-switch-error');
const sessionSwitchMessage = document.getElementById('session-switch-message');
const sessionSwitchRetry = document.getElementById('session-switch-retry');
const targetLabel = document.getElementById('target');
const sessionMute = document.getElementById('session-mute');
const muteManagerOpen = document.getElementById('mute-manager-open');
const muteManager = document.getElementById('mute-manager');
const muteManagerRows = document.getElementById('mute-manager-rows');
const muteManagerStatus = document.getElementById('mute-manager-status');
const muteManagerClose = document.getElementById('mute-manager-close');
const progressMuteStatus = document.getElementById('progress-mute-status');
const muteSupported = typeof bridge.sessionMutes === 'function' && typeof bridge.setSessionMute === 'function';
muteManagerOpen.hidden = !muteSupported;
const modelTrigger = document.getElementById('model-trigger');
const modelLabel = document.getElementById('model-label');
const modelPicker = document.getElementById('model-picker');
const modelOptions = document.getElementById('model-options');
const effortField = document.getElementById('effort-field');
const modelEffort = document.getElementById('model-effort');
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
const progressUnfollow = document.getElementById('progress-unfollow');
const progressSubagents = document.getElementById('progress-subagents');
const progressListHeading = document.getElementById('progress-list-heading');
const progressGroups = {
  background: { button: progressOther, label: '后台运行', chip: '后台运行' },
  pending: { button: document.getElementById('progress-pending'), label: '待处理', chip: '待处理' },
  completed: { button: document.getElementById('progress-results'), label: '完成未读', chip: '完成未读' },
  failed: { button: document.getElementById('progress-failures'), label: '运行失败', chip: '失败' },
  mutes: { button: document.getElementById('progress-mutes'), label: '静音管理', chip: '静音' },
};
const progressList = document.getElementById('progress-list');
const progressRows = document.getElementById('progress-list-rows');
const progressListClose = document.getElementById('progress-list-close');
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
const stagedFiles = new Map();
const submissions = new Map();
const thoughtExpanded = new Set();
const subagentFilters = new Map();
let sessionMutes = new Map();
let muteRefreshSerial = 0;
let muteExpiryTimer;
let mutingSession;
let muteListSignature = '';
let muteManagerFeedback = '';
let muteCountdown;
const muteTitles = new Map();
const archivingSessions = new Set();
const runningPhases = new Set(['thinking', 'working', 'replying', 'waiting']);
const stoppingTurns = new Set();
let sessions = [];
let sessionId = '';
let revision = -1;
let requestEpoch = 0;
let watchingSessionEpoch;
let refreshTimer;
let interactionTimer;
let pendingInteraction;
let presentedInteraction;
const interactionSubmissions = new Map();
let interactionAutoOpen;
let questionInputs = [];
let pollTimer;
let phase = 'idle';
let visible = Boolean(!bridge.onVisibility && !document.hidden);
let minimizeCycle;
let shownMinimizeCycle;
let selectionRevision;
let switchingSession = false;
let sessionSwitchFailure;
let creatingSession = false;
let newSessionFeedback;
let connected;
let sessionServiceOffline = false;
let desktopWindow = 'visible';
let interactionConnected = true;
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
let compactPrivacy = false;
let displayMode = 'background';
let displayedPendingCount = 0;
let changingMode = false;
let progressRevision = -1;
let currentProgress = null;
let progressConnected = false;
let disconnectedAt = 0;
let displayedProgressTask;
let followedRun;
let listOpen = false;
let listChanging = false;
let listSignature = '';
let progressListGroup = 'background';
let pendingSubagentSession;
let displayedCompletions = [];
let olderBefore = null;
let historyRequest;
let olderFrames = [];
const retainedFrames = new Map();
let liveTranscript;
let streamEntry;
let unseenReply = false;
let queuePanel;
let progressActionError;
const seenOutcomes = new Set();
let outcomeReviewOnly = false;
let outcomeReadSerial = 0;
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
  if (!submissions.has(id)) {
    let retry;
    try {
      const saved = JSON.parse(localStorage.getItem('dsh-card-send:' + id) || 'null');
      if (saved && typeof saved.original === 'string' && typeof saved.text === 'string' &&
        typeof saved.requestId === 'string' && /^[a-f0-9-]{36}$/i.test(saved.requestId) &&
        Array.isArray(saved.receipts) && saved.receipts.every((id) => typeof id === 'string')) retry = saved;
    } catch {
      // An unreadable retry record does not affect the draft.
    }
    submissions.set(id, { queued: new Set(), observed: new Map(), retry });
  }
  return submissions.get(id);
}

function storeDraftItem(key, value) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Keep the current draft available in memory if local storage is unavailable.
  }
}

function draftAttachments(id) {
  if (!id) return [];
  if (!stagedFiles.has(id)) {
    let files = [];
    try {
      const saved = JSON.parse(localStorage.getItem('dsh-card-files:' + id) || '[]');
      if (Array.isArray(saved)) files = saved.filter((file) => file && typeof file.name === 'string' &&
        typeof file.receiptId === 'string' && /^[a-f0-9-]{36}$/i.test(file.receiptId));
    } catch {
      // An unreadable attachment record does not affect the text draft.
    }
    stagedFiles.set(id, files);
    submission(id).verifyFiles = files.length > 0;
  }
  return stagedFiles.get(id);
}

function saveAttachments(id, files) {
  stagedFiles.set(id, files);
  storeDraftItem('dsh-card-files:' + id, files.length ? files.map(({ receiptId, name, size }) => ({ receiptId, name, size })) : undefined);
}

async function verifyAttachments(id) {
  const state = submission(id);
  const files = draftAttachments(id);
  if (!files.length || state.checkingFiles || typeof bridge.checkFiles !== 'function') return;
  state.checkingFiles = true;
  state.verifyFiles = false;
  updateComposer();
  try {
    const result = await bridge.checkFiles({ sessionId: id, receipts: files.map((file) => file.receiptId) });
    if (!result?.ok || !Array.isArray(result.invalid)) return;
    const invalid = new Set(result.invalid);
    const checked = new Set(files.map((file) => file.receiptId));
    for (const file of draftAttachments(id)) if (checked.has(file.receiptId)) file.expired = invalid.has(file.receiptId);
  } catch {
    // The host still validates the upload on send.
  } finally {
    state.checkingFiles = false;
    if (sessionId === id) updateComposer();
  }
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
  if (sessionId && submission(sessionId).restoringQueue) {
    setStatus('正在撤回到草稿');
    return;
  }
  if (newSessionFeedback) {
    setStatus(newSessionFeedback, true);
    return;
  }
  if (!sessionId) {
    setStatus(sessions.length ? '请选择要继续的会话' : connected ? '暂无会话' : '正在连接');
    return;
  }
  const state = submission(sessionId);
  if (state.error) setStatus(state.error, true);
  else if (state.sending) setStatus('正在提交');
  else if (reading) setStatus('正在读取会话');
  else if (state.checkingFiles) setStatus('正在检查草稿附件');
  else if (draftAttachments(sessionId).some((file) => file.expired)) setStatus('请移除已失效的附件，再重新添加。', true);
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
  const running = runningPhases.has(phase);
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
    const firstRead = !selectedModel;
    selectedModel = result.selected;
    lastUsedModel = result.lastUsed;
    updateModelTrigger(sessions.find((item) => item.id === id));
    if (modelPicker.open && firstRead && !pickerChoice()) {
      modelOptions.selectedIndex = modelChoices.findIndex((item) => sameModel(item, selectedModel));
      renderModelEfforts();
    } else if (modelPicker.open) updateModelPickerControls();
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

function renderModelEfforts() {
  const choice = pickerChoice();
  const defaultChoice = choice?.efforts.find((effort) => effort.id === choice.defaultEffort);
  const automatic = node('option', '', defaultChoice ? '默认 · ' + defaultChoice.name : '默认');
  automatic.value = '';
  modelEffort.replaceChildren(
    automatic,
    ...(choice?.efforts || []).map((effort) => {
      const option = node('option', '', effort.name || effort.id);
      option.value = effort.id;
      option.title = effort.description || '';
      return option;
    }),
  );
  effortField.hidden = !choice?.efforts.length;
  modelEffort.value = sameModel(choice, selectedModel) ? selectedModel.reasoningEffort || '' : '';
  if (modelEffort.selectedIndex < 0) modelEffort.value = '';
  updateModelPickerControls();
}

function updateModelPickerControls() {
  const choice = pickerChoice();
  modelOptions.disabled = !modelChoices.length || Boolean(modelSwitchSession);
  modelEffort.disabled = Boolean(modelSwitchSession);
  const sameEffort = (modelEffort.value || undefined) === selectedModel?.reasoningEffort;
  const same = sameModel(choice, selectedModel);
  modelApply.disabled = !choice || (same && sameEffort) || Boolean(modelSwitchSession);
  modelApply.textContent = modelSwitchSession ? '正在应用' : same ? '应用' : '切换';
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
  effortField.hidden = true;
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
          defaultEffort: model.defaultEffort,
          efforts: model.efforts ?? [],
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
    renderModelEfforts();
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
  const reasoningEffort = modelEffort.value || undefined;
  updateComposer();
  updateModelPickerControls();
  setModelMessage('正在应用模型设置…');
  try {
    const result = await bridge.selectModel({
      sessionId: id,
      provider: choice.provider,
      model: choice.model,
      reasoningEffort,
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

function closeQueue() {
  clearTimeout(queuePanel?.timer);
  queuePanel = undefined;
  if (queueDialog.open) {
    queueDialog.close();
    requestAnimationFrame(reviewVisibleCompletions);
  }
}

function renderQueue(panel) {
  queueStatus.textContent = panel.feedback || (panel.items === undefined ? '正在读取队列…' :
    panel.items.length ? '仍在等待发送的消息' : '没有排队消息');
  queueStatus.dataset.error = String(panel.error);
  const signature = JSON.stringify([panel.items, panel.withdrawing, panel.confirmRestore, draftValue(panel.sessionId)]);
  if (panel.signature === signature) return;
  panel.signature = signature;
  const focused = document.activeElement?.dataset.queueItem;
  queueItems.replaceChildren(...(panel.items ?? []).map((item) => {
    const entry = node('li', 'queue-item');
    if (item.text) entry.append(node('p', '', item.text));
    if (item.truncated) entry.append(node('p', '', '文字超过浮窗草稿上限，当前显示部分内容。'));
    const detail = node('div', 'queue-item-details');
    if (item.attachments.length) detail.append(node('span', '', item.attachments.join('、')));
    else if (!item.text) detail.append(node('span', '', '无可预览的内容'));
    const button = node('button', '', panel.withdrawing === item.id ? '正在撤回…' : '撤回');
    button.type = 'button';
    button.dataset.queueItem = item.id;
    button.disabled = Boolean(panel.withdrawing);
    button.addEventListener('click', () => void withdrawQueued(panel, item.id));
    detail.append(button);
    if (!item.truncated && item.text.trim() && panel.confirmRestore?.id !== item.id) {
      const restore = node('button', '', '撤回到草稿');
      restore.type = 'button';
      restore.disabled = Boolean(panel.withdrawing);
      restore.addEventListener('click', () => requestDraftRestore(panel, item));
      detail.append(restore);
    }
    entry.append(detail);
    if (panel.confirmRestore?.id === item.id) {
      const hasDraft = Boolean(draftValue(panel.sessionId));
      const prompt = node('div', 'queue-restore-confirm');
      const hint = [hasDraft ? '已有草稿，撤回的文字会追加到末尾。' : '', item.attachments.length ? '附件需要重新添加。' : ''].filter(Boolean).join(' ');
      if (hint) prompt.append(node('p', '', hint));
      const actions = node('div', 'queue-item-details');
      const cancel = node('button', '', '取消');
      cancel.type = 'button';
      cancel.addEventListener('click', () => { panel.confirmRestore = undefined; renderQueue(panel); });
      const confirm = node('button', '', hasDraft ? '撤回并追加' : '确认撤回到草稿');
      confirm.type = 'button';
      confirm.addEventListener('click', () => void withdrawQueued(panel, item.id, panel.confirmRestore));
      actions.append(cancel, confirm);
      prompt.append(actions);
      entry.append(prompt);
    }
    return entry;
  }));
  if (focused && !panel.withdrawing) {
    const button = Array.from(queueItems.querySelectorAll('button')).find((entry) => entry.dataset.queueItem === focused);
    (button ?? document.getElementById('queue-close')).focus({ preventScroll: true });
  }
}

async function refreshQueue(panel) {
  if (queuePanel !== panel || panel.withdrawing) return;
  const request = ++panel.request;
  try {
    const result = await bridge.queue(panel.sessionId);
    if (queuePanel !== panel || request !== panel.request) return;
    if (!result?.ok || !Array.isArray(result.items)) throw new Error(result?.message || '读取队列失败');
    panel.items = result.items;
    if (panel.confirmRestore && !panel.items.some((item) => item.id === panel.confirmRestore.id && item.text === panel.confirmRestore.text &&
      JSON.stringify(item.attachments) === JSON.stringify(panel.confirmRestore.attachments))) {
      panel.confirmRestore = undefined;
      panel.feedback = '排队消息已变化，请重新确认';
      panel.error = true;
    }
    if (panel.readError) {
      panel.feedback = '';
      panel.error = false;
      panel.readError = false;
    }
  } catch (error) {
    if (queuePanel !== panel || request !== panel.request) return;
    panel.items = undefined;
    panel.feedback = error.message || '读取队列失败';
    panel.error = true;
    panel.readError = true;
  }
  renderQueue(panel);
  panel.timer = setTimeout(() => void refreshQueue(panel), 1500);
}

function mergeRestoredDraft(text, restored) {
  return text ? text + '\n\n' + restored : restored;
}

function requestDraftRestore(panel, item) {
  if (queuePanel !== panel || panel.withdrawing) return;
  if (draftValue(panel.sessionId) || item.attachments.length) {
    panel.feedback = '';
    panel.error = false;
    panel.confirmRestore = item;
    renderQueue(panel);
  } else void withdrawQueued(panel, item.id, item);
}

async function withdrawQueued(panel, itemId, restoreItem) {
  if (queuePanel !== panel || panel.withdrawing) return;
  const id = panel.sessionId;
  const state = restoreItem ? submission(id) : undefined;
  if (state?.sending || state?.restoringQueue) {
    panel.feedback = '草稿正在提交，请稍后撤回';
    panel.error = true;
    renderQueue(panel);
    return;
  }
  if (restoreItem && mergeRestoredDraft(draftValue(id), restoreItem.text).length > draft.maxLength) {
    panel.feedback = '合并后超过草稿字数上限，请先整理现有草稿';
    panel.error = true;
    renderQueue(panel);
    return;
  }
  panel.confirmRestore = undefined;
  panel.request += 1;
  clearTimeout(panel.timer);
  panel.withdrawing = itemId;
  panel.feedback = '';
  panel.error = false;
  panel.readError = false;
  if (state) {
    state.restoringQueue = true;
    if (sessionId === id) updateComposer();
  }
  renderQueue(panel);
  try {
    const result = await bridge.withdraw({ sessionId: id, itemId, ...(restoreItem ? {
      restoreText: restoreItem.text, restoreAttachments: restoreItem.attachments,
    } : {}) });
    if (!result?.ok) throw new Error(result?.message || '撤回失败');
    panel.items = panel.items?.filter((item) => item.id !== itemId);
    if (restoreItem) {
      const text = mergeRestoredDraft(draftValue(id), result.item?.text ?? restoreItem.text);
      saveDraft(id, text);
      if (sessionId === id) {
        draft.value = text;
        updateComposer();
      }
      const attachments = result.item?.attachments ?? restoreItem.attachments;
      panel.feedback = '已撤回到草稿' + (attachments.length ? '，请重新添加附件' : '');
    } else panel.feedback = '已撤回这条消息';
  } catch (error) {
    panel.feedback = error.message || '撤回失败';
    panel.error = true;
    if (state && queuePanel !== panel) state.error = panel.feedback;
  } finally {
    if (state) {
      state.restoringQueue = false;
      if (sessionId === id) updateComposer();
    }
    if (queuePanel === panel) {
      panel.withdrawing = undefined;
      renderQueue(panel);
      document.getElementById('queue-close').focus({ preventScroll: true });
      void refreshQueue(panel);
    }
  }
}

function openQueue() {
  if (queueOpen.disabled || queueDialog.open) return;
  const panel = { sessionId, request: 0, error: false };
  queuePanel = panel;
  renderQueue(panel);
  queueDialog.showModal();
  void refreshQueue(panel);
}

function desktopConnectionMessage() {
  if (desktopWindow === 'tray') return '主窗口已收起到托盘';
  if (desktopWindow === 'minimized') return '主窗口已最小化';
  return '主界面正在重连';
}

function updateDesktopStatus() {
  desktopStatus.hidden = connected !== false && !sessionServiceOffline;
  desktopStatus.textContent = sessionServiceOffline
    ? '会话服务连接中断，正在重试'
    : desktopConnectionMessage() + (desktopWindow === 'visible' ? '，暂时无法切换会话或处理请求' : '，打开后可切换会话或处理请求');
}

function mutedUntil(id) {
  const until = sessionMutes.get(id);
  return until > Date.now() ? until : undefined;
}

function paintMuteButton(button, id, compact = false) {
  const until = mutedUntil(id);
  const title = until ? '解除会话静音（当前静音至 ' + new Date(until).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + '）' : '静音此会话的 Windows 通知 30 分钟';
  button.textContent = until ? (compact ? '静音中' : '解除静音') : (compact ? '静音' : '静音 30 分钟');
  button.title = title;
  button.setAttribute('aria-label', title);
  button.setAttribute('aria-pressed', String(Boolean(until)));
  button.disabled = Boolean(mutingSession);
}

function muteTitle(id) {
  const session = sessions.find((item) => item.id === id);
  const task = [currentProgress?.currentSession, ...(currentProgress?.tasks ?? []), ...(currentProgress?.recent ?? [])]
    .find((item) => item?.sessionId === id);
  return sessionTitle({ id, lastUser: session?.lastUser || task?.lastUser || muteTitles.get(id) });
}

function renderMuteManager() {
  const compact = !expanded && listOpen && progressListGroup === 'mutes';
  if (!visible || (!compact && !muteManager.open)) return;
  const rows = compact ? progressRows : muteManagerRows;
  const message = compact ? progressMuteStatus : muteManagerStatus;
  const now = Date.now();
  const entries = [...sessionMutes].filter(([, until]) => until > now).sort((a, b) => a[1] - b[1]).map(([id, until], index) => ({
    id,
    label: compactPrivacy ? '会话 ' + (index + 1) : muteTitle(id),
    remaining: Math.ceil((until - now) / 60_000),
  }));
  if (message.textContent !== muteManagerFeedback) message.textContent = muteManagerFeedback;
  message.hidden = !muteManagerFeedback;
  const signature = JSON.stringify([compact, mutingSession, entries]);
  if (signature === muteListSignature) return;
  muteListSignature = signature;
  const oldButtons = [...rows.querySelectorAll('button')];
  const focusedIndex = oldButtons.indexOf(document.activeElement);
  const focusedId = oldButtons[focusedIndex]?.dataset.muteSession;
  rows.replaceChildren(...(entries.length ? entries.map(({ id, label, remaining }) => {
    const row = node('li', 'mute-manager-row');
    const name = node('span', 'mute-manager-name', label);
    name.title = label;
    const countdown = node('span', 'mute-manager-time', '剩 ' + remaining + ' 分钟');
    const release = node('button', 'mute-manager-release', mutingSession === id ? '正在解除…' : '解除静音');
    release.type = 'button';
    release.dataset.muteSession = id;
    release.setAttribute('aria-label', '解除静音 · ' + label);
    release.setAttribute('aria-disabled', String(Boolean(mutingSession)));
    release.addEventListener('click', () => void changeSessionMute(id, false, true));
    row.append(name, countdown, release);
    return row;
  }) : [node('li', 'mute-manager-empty', '当前没有静音会话')]));
  if (focusedId) {
    const buttons = [...rows.querySelectorAll('button')];
    const next = buttons.find((button) => button.dataset.muteSession === focusedId) ??
      buttons[Math.min(focusedIndex, buttons.length - 1)] ?? (compact ? progressListClose : muteManagerClose);
    next.focus({ preventScroll: true });
  }
}

async function refreshCompactMuteManager() {
  muteManagerFeedback = '';
  await refreshSessionMutes(true);
  if (expanded || !listOpen || progressListGroup !== 'mutes' || compactPrivacy || !sessionMutes.size) return;
  try {
    const result = await bridge.sessions();
    for (const session of result.sessions ?? []) {
      if (session.lastUser && mutedUntil(session.id)) muteTitles.set(session.id, session.lastUser);
    }
    renderMuteManager();
  } catch {
    // The local mute list stays usable while DSH is offline.
  }
}

function openMuteManager() {
  if (muteManager.open) return;
  muteManagerFeedback = '';
  muteListSignature = '';
  muteManager.showModal();
  renderMuteManager();
  clearInterval(muteCountdown);
  muteCountdown = setInterval(renderMuteManager, 1000);
  void refreshSessionMutes(true);
}

function paintSessionMutes() {
  if (!visible) return;
  if (expanded) {
    paintMuteButton(sessionMute, sessionId);
    renderMuteManager();
  } else renderProgress();
}

function applySessionMutes(entries) {
  if (!Array.isArray(entries)) return;
  const now = Date.now();
  sessionMutes = new Map(entries.filter(([, until]) => until > now));
  for (const id of muteTitles.keys()) if (!sessionMutes.has(id)) muteTitles.delete(id);
  clearTimeout(muteExpiryTimer);
  const nextExpiry = Math.min(Infinity, ...sessionMutes.values());
  if (Number.isFinite(nextExpiry)) {
    muteExpiryTimer = setTimeout(() => applySessionMutes([...sessionMutes]), Math.max(1, nextExpiry - Date.now()));
  }
  paintSessionMutes();
}

async function refreshSessionMutes(reportError = false) {
  if (mutingSession || typeof bridge.sessionMutes !== 'function') return;
  const serial = ++muteRefreshSerial;
  try {
    const entries = await bridge.sessionMutes();
    if (serial === muteRefreshSerial) applySessionMutes(entries);
  } catch {
    if (reportError && serial === muteRefreshSerial) {
      muteManagerFeedback = '无法读取静音设置，请关闭后重试';
      renderMuteManager();
    }
  }
}

async function changeSessionMute(id, muted = !mutedUntil(id), fromManager = false) {
  if (!id || mutingSession || typeof bridge.setSessionMute !== 'function') return;
  if (fromManager) muteManagerFeedback = '';
  muteRefreshSerial += 1;
  mutingSession = id;
  paintSessionMutes();
  try {
    const result = await bridge.setSessionMute(id, muted);
    if (!result?.ok) throw new Error(result?.message || '无法更新会话静音');
    applySessionMutes(result.mutes);
  } catch (error) {
    if (fromManager) muteManagerFeedback = error.message || '无法解除静音，请重试';
    else if (expanded && sessionId === id) {
      submission(id).error = error.message || '无法更新会话静音';
      updateStatus();
    } else progressActionError = error.message || '无法更新会话静音';
  } finally {
    mutingSession = undefined;
    paintSessionMutes();
  }
}

function updateComposer() {
  sessionSwitchError.hidden = !sessionSwitchFailure;
  sessionSwitchRetry.disabled = switchingSession || connected === false;
  const switchMessage = sessionSwitchFailure?.message ?? '';
  if (sessionSwitchMessage.textContent !== switchMessage) sessionSwitchMessage.textContent = switchMessage;
  const selected = sessions.find((session) => session.id === sessionId);
  const state = selected ? submission(sessionId) : undefined;
  const restoring = Boolean(state?.restoringQueue);
  draft.disabled = !selected;
  draft.readOnly = restoring;
  sessionMute.hidden = !selected || typeof bridge.setSessionMute !== 'function';
  if (!sessionMute.hidden) paintMuteButton(sessionMute, sessionId);
  queueOpen.disabled = !selected || switchingSession || restoring || typeof bridge.queue !== 'function' || typeof bridge.withdraw !== 'function';
  draft.placeholder = selected ? '继续这段对话…' : '选择会话以继续对话';
  targetLabel.textContent = selected ? '发送到 ' + sessionTitle(selected) : '请选择会话';
  targetLabel.title = targetLabel.textContent;
  const sending = state?.sending;
  const files = draftAttachments(sessionId);
  const checkingFiles = selected && (submission(sessionId).checkingFiles ||
    (typeof bridge.checkFiles === 'function' && submission(sessionId).verifyFiles));
  const picking = selected && submission(sessionId).picking;
  send.disabled =
    !selected ||
    switchingSession ||
    sending ||
    restoring ||
    (reading && Boolean(state?.retry)) ||
    picking ||
    checkingFiles ||
    files.some((file) => file.expired) ||
    modelSwitchSession === sessionId ||
    draft.value.length > draft.maxLength ||
    (!draft.value.trim() && !files.length);
  pickFilesButton.disabled =
    !selected || switchingSession || restoring || picking || sending || typeof bridge.pickFiles !== 'function';
  pickFilesButton.textContent = picking ? '添加中' : '附件';
  renderDraftFiles(files, Boolean(sending || picking));
  updateDesktopStatus();
  newSessionButton.disabled = typeof bridge.newSession !== 'function' || connected === false || creatingSession;
  send.firstChild.textContent = sending ? '提交中 ' : '发送 ';
  updateModelTrigger(selected);
  renderStopTurn();
  updateStatus();
}

function renderDraftFiles(files, disabled) {
  const signature = JSON.stringify([sessionId, files.map(({ receiptId, expired }) => [receiptId, expired]), disabled]);
  if (draftFiles.dataset.signature === signature) return;
  draftFiles.dataset.signature = signature;
  draftFiles.hidden = !files.length;
  draftFiles.replaceChildren(
    ...files.map((file) => {
      const chip = node('span', 'draft-file');
      chip.dataset.expired = String(Boolean(file.expired));
      const label = node('button', 'draft-file-preview');
      label.type = 'button';
      label.title = '预览 ' + file.name;
      if (file.preview?.kind === 'image') {
        const thumbnail = node('img', 'draft-thumbnail');
        thumbnail.src = file.preview.src;
        thumbnail.alt = '';
        label.append(thumbnail);
      }
      label.append(node('span', 'draft-file-name', file.name + (file.expired ? '（已失效）' : '')));
      label.addEventListener('click', () => showAttachmentPreview(file.name, file.preview, file.size));
      const remove = node('button', '', '×');
      remove.type = 'button';
      remove.disabled = disabled;
      remove.setAttribute('aria-label', '移除附件 ' + file.name);
      remove.addEventListener('click', () => {
        saveAttachments(sessionId, files.filter((item) => item !== file));
        submission(sessionId).error = undefined;
        updateComposer();
      });
      chip.append(label, remove);
      return chip;
    }),
  );
}

function pickAttachments() {
  if (!pickFilesButton.disabled) void addDraftAttachments((id) => bridge.pickFiles(id));
}

async function addDraftAttachments(load) {
  const id = sessionId;
  if (!id || draft.disabled || switchingSession) return;
  const state = submission(id);
  if (state.sending || state.picking || state.restoringQueue) return;
  state.picking = true;
  state.error = undefined;
  updateComposer();
  try {
    const results = await load(id);
    const ready = results.filter((item) => item?.ok && item.receiptId);
    if (ready.length) saveAttachments(id, [...draftAttachments(id), ...ready]);
    const firstFailure = results.find((item) => item?.ok === false);
    if (firstFailure) state.error = firstFailure.message;
  } catch (error) {
    state.error = error.message || '无法添加附件';
  } finally {
    state.picking = false;
    updateComposer();
  }
}

async function startNewSession() {
  if (newSessionButton.disabled) return;
  const cycle = minimizeCycle;
  const origin = sessionId;
  creatingSession = true;
  newSessionFeedback = undefined;
  updateComposer();
  try {
    const result = await bridge.newSession(origin);
    if (!result?.ok || !result.sessionId) throw new Error(result?.message || '新建会话失败');
    if (!visible || !expanded || cycle !== minimizeCycle) return;
    if (!sessions.some((item) => item.id === result.sessionId)) {
      sessions = [{ id: result.sessionId, lastUser: '新会话', phase: 'idle' }, ...sessions];
    }
    if (result.synced === true || sessionId === result.sessionId) {
      if (sessionId === origin || sessionId === result.sessionId) {
        selectSession(result.sessionId);
        draft.focus();
      } else renderSessions();
    } else {
      renderSessions();
      if (sessionId === origin) newSessionFeedback = '会话已新建，主界面暂未确认切换。';
    }
  } catch (error) {
    if (visible && expanded && cycle === minimizeCycle && sessionId === origin)
      newSessionFeedback = error.message || '新建会话失败';
  } finally {
    creatingSession = false;
    updateComposer();
  }
}

function showEmpty(text) {
  messages.replaceChildren(node('p', 'empty', text));
}

function renderSessions() {
  const rows = new Map(Array.from(sessionsNode.children, (row) => [row.dataset.sessionTab, row]));
  let before = sessionsNode.firstElementChild;
  for (const session of sessions) {
    let row = rows.get(session.id);
    if (!row) {
      row = node('div', 'session-tab');
      row.dataset.sessionTab = session.id;
      const tab = node('button', 'session');
      tab.type = 'button';
      tab.dataset.session = session.id;
      const dot = node('span', 'session-dot');
      dot.setAttribute('aria-hidden', 'true');
      tab.append(dot, node('span', 'session-title'));
      const archive = node('button', 'session-archive', '归档');
      archive.type = 'button';
      archive.dataset.archiveSession = session.id;
      row.append(tab, archive);
    }
    rows.delete(session.id);
    const [tab, archive] = row.children;
    const title = sessionTitle(session);
    tab.title = title;
    tab.firstElementChild.dataset.phase = session.phase;
    if (tab.lastElementChild.textContent !== title) tab.lastElementChild.textContent = title;
    const selected = session.id === sessionId;
    row.classList.toggle('is-selected', selected);
    tab.setAttribute('aria-current', String(selected));
    tab.disabled = !selected && connected === false;
    archive.title = '归档 ' + title;
    archive.setAttribute('aria-label', archive.title);
    archive.disabled = typeof bridge.archiveSession !== 'function' || archivingSessions.has(session.id);
    if (row !== before) sessionsNode.insertBefore(row, before);
    before = row.nextElementSibling;
  }
  for (const row of rows.values()) row.remove();
}

async function archiveSession(id) {
  if (archivingSessions.has(id) || !sessions.some((session) => session.id === id)) return;
  archivingSessions.add(id);
  renderSessions();
  try {
    const result = await bridge.archiveSession(id);
    if (!result?.ok) throw new Error(result?.message || '归档失败');
    sessions = sessions.filter((session) => session.id !== id);
    if (id === sessionId) {
      selectSession('');
    } else {
      renderSessions();
      restart();
    }
    setStatus('已归档');
  } catch (error) {
    setStatus(error.message || '归档失败', true);
  } finally {
    archivingSessions.delete(id);
    renderSessions();
  }
}

function renderStopTurn() {
  stopTurn.hidden = typeof bridge.stopTurn !== 'function' || !sessionId || !runningPhases.has(phase);
  stopTurn.disabled = stoppingTurns.has(sessionId);
  stopTurn.textContent = stopTurn.disabled ? '正在停止' : '停止任务';
}

async function requestStopTurn() {
  const id = sessionId;
  if (!id || stopTurn.hidden || stoppingTurns.has(id)) return;
  stoppingTurns.add(id);
  renderStopTurn();
  try {
    const result = await bridge.stopTurn(id);
    if (!result?.ok) throw new Error(result?.message || '停止失败');
    if (id === sessionId && runningPhases.has(phase)) setStatus('已请求停止');
  } catch (error) {
    if (id === sessionId) setStatus(error.message || '停止失败', true);
  } finally {
    stoppingTurns.delete(id);
    renderStopTurn();
  }
}

function setInteractionStatus(text, error = false) {
  interactionStatus.textContent = text;
  interactionStatus.dataset.error = String(error);
}

function closeInteraction() {
  if (interactionDialog.open) interactionDialog.close();
  presentedInteraction = undefined;
}

function interactionKey(target) {
  if (target) return JSON.stringify([target.sessionId, target.key]);
}

function updateInteraction() {
  interactionOpen.hidden = !pendingInteraction || !interactionConnected;
  interactionOpen.textContent = pendingInteraction?.kind === 'approval' ? '处理授权' : '回答问题';
  if (presentedInteraction) {
    const key = interactionKey(presentedInteraction);
    const matches = interactionKey(pendingInteraction) === key;
    const sending = interactionSubmissions.get(key) === 'sending';
    if (sending) setInteractionStatus('正在提交…');
    else if (!interactionConnected) {
      setInteractionStatus(desktopConnectionMessage() + '，已保留本次填写内容', true);
    } else if (!matches) setInteractionStatus('这条请求已处理或暂不可用', true);
    else if (interactionStatus.textContent.endsWith('已保留本次填写内容')) setInteractionStatus('');
    for (const button of interactionActions.children) button.disabled = sending || !interactionConnected || !matches;
  }
  if (interactionConnected && interactionAutoOpen === sessionId && pendingInteraction && !document.querySelector('dialog[open]')) {
    interactionAutoOpen = undefined;
    openInteraction();
  }
}

async function watchInteraction(epoch) {
  if (typeof bridge.interaction !== 'function' || !sessionId) return;
  const id = sessionId;
  try {
    const result = await bridge.interaction(id);
    if (epoch !== requestEpoch || id !== sessionId) return;
    interactionConnected = result?.ok === true && result.connected !== false;
    if (interactionConnected) {
      const target = result.interaction?.sessionId === id ? result.interaction : undefined;
      pendingInteraction = interactionSubmissions.get(interactionKey(target)) === 'handled' ? undefined : target;
    }
  } catch {
    if (epoch !== requestEpoch || id !== sessionId) return;
    interactionConnected = false;
  }
  updateInteraction();
  if (visible && expanded && epoch === requestEpoch) {
    interactionTimer = setTimeout(() => void watchInteraction(epoch), 1400);
  }
}

function renderQuestion(item, index) {
  const field = node('fieldset');
  field.append(node('legend', '', item.question));
  if (item.detail) {
    const detail = node('div', 'markdown');
    renderCardMarkdown(detail, item.detail);
    field.append(detail);
  }
  const options = (item.options || []).map((choice) => {
    const label = node('label');
    const option = node('input');
    option.type = item.multiSelect ? 'checkbox' : 'radio';
    option.name = 'question-' + index;
    option.value = choice.label;
    const labelText = node('span', '', choice.label);
    if (choice.description) {
      labelText.append(node('small', '', ' · ' + choice.description));
    }
    label.append(option, labelText);
    field.append(label);
    return option;
  });
  let custom;
  if (!item.intent) {
    custom = node('input');
    custom.type = 'text';
    custom.maxLength = 32000;
    custom.placeholder = options.length ? '其他答案' : '输入答案';
    custom.setAttribute('aria-label', custom.placeholder + ' · ' + item.question);
    custom.addEventListener('input', () => {
      if (!item.multiSelect && custom.value.trim()) for (const option of options) option.checked = false;
    });
    if (!item.multiSelect)
      for (const option of options)
        option.addEventListener('change', () => {
          custom.value = '';
        });
    field.append(custom);
  }
  questionInputs.push({ id: item.id, options, custom });
  return field;
}

function openInteraction() {
  const target = pendingInteraction;
  if (!interactionConnected || !target || target.sessionId !== sessionId || document.querySelector('dialog[open]')) return;
  presentedInteraction = target;
  questionInputs = [];
  setInteractionStatus('');
  const submitButton = node('button', '', target.kind === 'approval' ? '允许一次' : '提交答案');
  submitButton.type = 'submit';
  if (target.kind === 'approval') {
    interactionTitle.textContent = '授权请求';
    interactionContent.replaceChildren(node('p', '', target.toolName || '工具授权'));
    if (target.reason) interactionContent.append(node('p', '', target.reason));
    const reject = node('button', '', '拒绝');
    reject.type = 'button';
    reject.addEventListener('click', () => void submitInteraction('rejected'));
    interactionActions.replaceChildren(reject, submitButton);
  } else {
    interactionTitle.textContent = '回答问题';
    interactionContent.replaceChildren(...target.questions.map(renderQuestion));
    interactionActions.replaceChildren(submitButton);
  }
  interactionDialog.showModal();
  updateInteraction();
  document.getElementById('interaction-close').focus();
}

async function submitInteraction(approvalDecision = 'allowed-once') {
  const target = presentedInteraction;
  const key = interactionKey(target);
  if (!interactionConnected || !target || key !== interactionKey(pendingInteraction) || target.sessionId !== sessionId ||
      interactionSubmissions.has(key)) return;
  let decision;
  if (target.kind === 'approval') {
    decision = { kind: 'approval', value: approvalDecision };
  } else {
    const answers = questionInputs.map(({ id, options, custom }) => ({
      id,
      selected: options.filter((option) => option.checked).map((option) => option.value),
      custom: custom?.value.trim() || undefined,
    }));
    if (answers.some((answer) => !answer.selected.length && !answer.custom)) {
      setInteractionStatus('请回答每个问题', true);
      return;
    }
    decision = { kind: 'question', value: { answers } };
  }
  interactionSubmissions.set(key, 'sending');
  updateInteraction();
  try {
    const result = await bridge.decide({ sessionId: target.sessionId, key: target.key, decision });
    if (!result?.ok) throw new Error(result?.message || 'DSH 未确认处理');
    interactionSubmissions.set(key, 'handled');
    if (interactionSubmissions.size > 64) {
      const stale = [...interactionSubmissions].find(([id, state]) => id !== key && state === 'handled');
      if (stale) interactionSubmissions.delete(stale[0]);
    }
    if (interactionKey(pendingInteraction) === key) pendingInteraction = undefined;
    if (interactionKey(presentedInteraction) === key) closeInteraction();
    if (sessionId === target.sessionId) {
      updateInteraction();
      setStatus('已处理');
    }
  } catch (error) {
    interactionSubmissions.delete(key);
    if (interactionKey(presentedInteraction) === key) {
      setInteractionStatus(error.message || '提交失败，请重试', true);
      updateInteraction();
    }
  }
}

function inlineText(text, limit) {
  const line = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(line);
  return chars.length > limit ? chars.slice(0, limit).join('') + '…' : line;
}

function toolLine(frame, withPrefix) {
  const entry = node('div', frame.ok === false ? 'tool-line failed' : 'tool-line');
  entry.dataset.toolFrame = frame.id;
  entry.append(
    node('span', 'marker', frame.ok === true ? '✓' : frame.ok === false ? '×' : '·'),
    node('span', '', (withPrefix === false ? '' : '工具调用 · ') + frame.text),
  );
  return entry;
}

function toolErrorDetails(frame, child = '') {
  if (frame.kind !== 'tool' || frame.ok !== false) return [];
  const key = sessionId + '/failure/' + child + '/' + frame.id;
  const details = node('details', 'tool-error-details');
  details.dataset.toolError = frame.id;
  details.open = thoughtExpanded.has(key);
  details.append(node('summary', '', '错误详情'));
  if (frame.errorText) {
    details.append(node('pre', '', frame.errorText));
    if (typeof bridge.copyToolError === 'function') {
      const copy = node('button', '', '复制错误信息');
      copy.type = 'button';
      copy.addEventListener('click', async () => {
        copy.disabled = true;
        try {
          copy.textContent = await bridge.copyToolError(frame.errorText) ? '已复制' : '复制失败，点击重试';
        } catch {
          copy.textContent = '复制失败，点击重试';
        } finally {
          copy.disabled = false;
        }
      });
      details.append(copy);
    }
  } else details.append(node('p', '', 'DSH 没有返回错误详情。'));
  details.addEventListener('toggle', () => {
    if (details.open) thoughtExpanded.add(key);
    else thoughtExpanded.delete(key);
  });
  return [details];
}

function streamingFrame(stream) {
  return stream?.text?.trim() ? { id: 'stream', kind: 'assistant', text: stream.text } : undefined;
}

function displayFrames(frames, stream, subagents) {
  const display = [];
  for (const frame of frames) {
    // 过程 + 对话都展示：用户消息、助手回复是会话上下文，缺了会显得不完整。
    if (!frame.text && !frame.media?.length && frame.kind !== 'tools') continue;
    // 运行时注入的 system-reminder 是内部状态，不是用户发的话，不放进对话气泡。
    if (frame.kind === 'user' && /^\s*<system-reminder>[\s\S]*<\/system-reminder>\s*$/.test(frame.text || '')) continue;
    const previous = display[display.length - 1];
    if (frame.kind === 'tool' && frame.ok !== false) {
      if (previous?.kind === 'tools' && previous.tools[0].historyBefore === frame.historyBefore) previous.tools.push(frame);
      else display.push({ id: frame.id + ':group', kind: 'tools', tools: [frame] });
    } else display.push(frame);
  }
  const live = streamingFrame(stream);
  if (live) display.push(live);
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
  error: '失败',
};

function subagentHasFailure(agent) {
  return agent.status === 'error' || (agent.tools ?? []).some((tool) => tool.ok === false);
}

function applySubagentFilter(entry, filter) {
  let visibleCount = 0;
  for (const row of entry.querySelectorAll('.subagent-row')) {
    row.hidden = filter === 'running' ? row.dataset.state !== 'running' : filter === 'failed' && row.dataset.failed !== 'true';
    if (!row.hidden) visibleCount += 1;
  }
  for (const button of entry.querySelectorAll('.subagent-filters button')) {
    button.setAttribute('aria-pressed', String(button.dataset.subagentFilter === filter));
  }
  entry.querySelector('.subagent-empty').hidden = visibleCount > 0;
}

function subagentRow(agent, row) {
  const key = sessionId + '/subagent/' + agent.id;
  if (!row) {
    row = node('details', 'subagent-row');
    row.dataset.agentId = agent.id;
    row.open = thoughtExpanded.has(key);
    row.append(node('summary'), node('div', 'subagent-tools'));
    const parent = sessionId;
    const load = async () => {
      if (row.dataset.history === 'loading' || row.dataset.history === 'ready' || typeof bridge.subagent !== 'function')
        return;
      row.dataset.history = 'loading';
      try {
        const result = await bridge.subagent(parent, agent.id);
        row.dataset.history = result?.ok ? 'ready' : 'error';
      } catch {
        row.dataset.history = 'error';
      }
      const description = row.querySelector('.subagent-history');
      description.textContent = row.dataset.history === 'error' ? '历史暂不可用，点击重试' : '暂无工具调用';
      description.disabled = row.dataset.history !== 'error';
    };
    const description = node('button', 'subagent-history', '正在读取工具调用…');
    description.type = 'button';
    description.disabled = true;
    description.addEventListener('click', () => void load());
    row.append(description);
    row.addEventListener('toggle', () => {
      if (row.open) {
        thoughtExpanded.add(key);
        void load();
      } else thoughtExpanded.delete(key);
    });
    if (row.open) void load();
  }
  const label = node('span', 'subagent-label', agent.label);
  label.title = agent.label;
  const state = node('span', 'subagent-state', subagentStatuses[agent.status]);
  state.dataset.state = agent.status;
  row.dataset.state = agent.status;
  row.dataset.failed = String(subagentHasFailure(agent));
  const heading = node('span', 'subagent-heading');
  heading.append(label, state);
  row.firstElementChild.replaceChildren(heading);
  const tools = agent.tools ?? [];
  if (tools.some((item) => item.ok === false)) {
    const jump = node('button', 'subagent-jump-failed', '定位失败工具');
    jump.type = 'button';
    jump.addEventListener('click', (event) => {
      event.preventDefault();
      row.open = true;
      requestAnimationFrame(() => {
        const failures = Array.from(row.querySelectorAll('.subagent-tools .tool-line.failed'));
        const failed = failures.find((item) => item.dataset.toolFrame === agent.failedToolId) ?? failures.pop();
        if (!failed || !row.isConnected || row.hidden) return;
        const details = Array.from(row.querySelectorAll('.tool-error-details')).find((item) => item.dataset.toolError === failed.dataset.toolFrame);
        if (details) details.open = true;
        failed.tabIndex = -1;
        failed.scrollIntoView({ block: 'center' });
        failed.focus({ preventScroll: true });
      });
    });
    heading.append(jump);
  }
  const toolsNode = row.children[1];
  const signature = JSON.stringify(tools);
  if (toolsNode.dataset.signature !== signature) {
    toolsNode.dataset.signature = signature;
    toolsNode.replaceChildren(...tools.flatMap((item) => [toolLine(item, true), ...renderFrameMedia(item, agent.id), ...toolErrorDetails(item, agent.id)]));
  }
  row.querySelector('.subagent-history').hidden = tools.length > 0;
  return row;
}

function imageElement(name, load) {
  const button = node('button', 'media-image');
  button.type = 'button';
  button.setAttribute('aria-label', '查看图片 ' + name);
  const image = node('img', 'message-img');
  image.alt = name;
  image.loading = 'lazy';
  image.decoding = 'async';
  const fail = () => {
    button.removeAttribute('aria-label');
    button.replaceChildren(node('span', 'media-file', name + ' · 图片暂不可用'));
    button.disabled = true;
  };
  image.addEventListener('error', fail, { once: true });
  button.append(image);
  void Promise.resolve()
    .then(load)
    .then((src) => {
      if (src) image.src = src;
      else fail();
    })
    .catch(fail);
  button.addEventListener('click', () => {
    if (image.naturalWidth) showAttachmentPreview(name, { kind: 'image', src: image.src });
  });
  return button;
}

function showAttachmentPreview(name, contents, bytes) {
  let preview = document.getElementById('image-preview');
  if (!preview) {
    preview = node('dialog');
    preview.id = 'image-preview';
    preview.setAttribute('aria-labelledby', 'attachment-preview-title');
    document.body.append(preview);
  }
  if (preview.open) return;
  const title = node('strong', 'attachment-preview-title', name);
  title.id = 'attachment-preview-title';
  title.title = name;
  const close = node('button', '', '关闭');
  close.type = 'button';
  close.addEventListener('click', () => preview.close());
  const header = node('header', 'attachment-preview-header');
  header.append(title, close);
  preview.replaceChildren(header);
  if (contents?.kind === 'image') {
    const image = node('img');
    image.src = contents.src;
    image.alt = name;
    image.addEventListener('error', () => image.replaceWith(node('p', 'attachment-preview-detail', '图片暂不可预览')), { once: true });
    preview.append(image);
  } else if (contents?.kind === 'text') {
    preview.append(node('pre', 'attachment-preview-text', (contents.text || '空文件') + (contents.truncated ? '\n…' : '')));
  } else {
    const size = Number.isSafeInteger(bytes) && bytes >= 0 ? bytes.toLocaleString('zh-CN') + ' 字节' : '';
    preview.append(node('p', 'attachment-preview-detail', size || '附件内容暂不可预览'));
  }
  preview.showModal();
}

async function readImage(query) {
  const result = await bridge.image(query);
  if (!result?.ok || !/^image\/(png|jpeg|gif|webp)$/.test(result.mediaType) || typeof result.data !== 'string')
    return undefined;
  return 'data:' + result.mediaType + ';base64,' + result.data;
}

function renderFrameMedia(frame, child, outcome) {
  if (!frame.media?.length) return [];
  const list = node('div', 'frame-media');
  const session = outcome?.sessionId ?? sessionId;
  for (const media of frame.media) {
    list.append(
      media.mediaType
        ? imageElement(media.name, () => readImage({ session, id: media.id, ...(child ? { child } : {}), ...(outcome ? { outcome: outcome.outcomeId } : {}), ...(frame.historyBefore ? { before: frame.historyBefore } : {}) }))
        : node('span', 'media-file', media.name),
    );
  }
  return [list];
}

function markdownImage(parent, source, alt, outcome, historyBefore) {
  const name = alt || '图片';
  const inline = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(source);
  const external = /^(?:[a-z][a-z\d+.-]*:|[/\\]{2})/i.test(source) && !/^[a-z]:[/\\]/i.test(source);
  if (!inline && external) {
    parent.append(node('span', 'media-file', name + ' · 外部图片已屏蔽'));
    return;
  }
  const session = outcome?.sessionId ?? sessionId;
  const getSource = () => inline ? source : readImage({
    session, source, ...(outcome ? { outcome: outcome.outcomeId } : {}),
    ...(historyBefore ? { before: historyBefore } : {}),
  });
  parent.append(imageElement(name, getSource));
}

function updateFrame(entry, frame, outcome) {
  const signature = JSON.stringify(frame);
  if (entry.dataset.signature === signature) return;
  entry.dataset.signature = signature;
  if (frame.kind === 'subagents') {
    const running = frame.subagents.filter((agent) => agent.status === 'running').length;
    const summary = node('summary', '', frame.subagents.length + ' 个子代理');
    if (running) summary.append(node('span', 'subagent-count', ' · ' + running + ' 个运行中'));
    if (entry.firstElementChild) entry.firstElementChild.replaceChildren(...summary.childNodes);
    else {
      const controls = node('div', 'subagent-filters');
      controls.setAttribute('role', 'group');
      controls.setAttribute('aria-label', '筛选子代理');
      for (const [filter, label] of [['all', '全部'], ['running', '运行中'], ['failed', '失败']]) {
        const button = node('button', '', label);
        button.type = 'button';
        button.dataset.subagentFilter = filter;
        button.dataset.label = label;
        button.addEventListener('click', () => {
          subagentFilters.set(sessionId, filter);
          applySubagentFilter(entry, filter);
        });
        controls.append(button);
      }
      entry.append(summary, controls, node('p', 'subagent-empty', '没有符合筛选条件的子代理'), node('div', 'subagent-list'));
    }
    const list = entry.querySelector('.subagent-list');
    const rows = new Map(Array.from(list.children, (row) => [row.dataset.agentId, row]));
    const ids = new Set(frame.subagents.map((agent) => agent.id));
    for (const [id, row] of rows) if (!ids.has(id)) row.remove();
    let before = list.firstElementChild;
    for (const agent of frame.subagents) {
      const row = subagentRow(agent, rows.get(agent.id));
      if (row !== before) list.insertBefore(row, before);
      before = row.nextElementSibling;
    }
    const counts = { all: frame.subagents.length, running, failed: frame.subagents.filter(subagentHasFailure).length };
    for (const button of entry.querySelectorAll('.subagent-filters button')) {
      button.textContent = button.dataset.label + ' ' + counts[button.dataset.subagentFilter];
    }
    applySubagentFilter(entry, subagentFilters.get(sessionId) ?? 'all');
  } else if (frame.kind === 'tools') {
    entry.replaceChildren(
      node('summary', '', frame.tools.length + ' 项工具调用'),
      ...frame.tools.flatMap((item) => [toolLine(item, true), ...renderFrameMedia(item)]),
    );
  } else if (frame.kind === 'tool') {
    entry.replaceChildren(toolLine(frame, true), ...renderFrameMedia(frame), ...toolErrorDetails(frame));
  } else if (frame.kind === 'reasoning') {
    entry.replaceChildren(node('summary', '', '思考 · ' + inlineText(frame.text, 56)), node('p', '', frame.text));
  } else if (frame.kind === 'assistant') {
    const content = node('div', 'markdown');
    renderCardMarkdown(content, frame.text, (parent, source, alt) => markdownImage(parent, source, alt, outcome, frame.historyBefore));
    entry.replaceChildren(node('span', 'frame-label', 'DeepSeek'), content, ...renderFrameMedia(frame, undefined, outcome));
  } else if (frame.kind === 'question') {
    entry.classList.add('question');
    entry.replaceChildren(node('span', 'frame-label', '问'), node('p', '', frame.text));
  } else {
    const text = node('p', '', frame.text);
    if (frame.kind === 'user')
      entry.replaceChildren(node('span', 'frame-label', '你'), text, ...renderFrameMedia(frame));
    else entry.replaceChildren(text);
  }
}

function renderFrames(frames, stream, subagents, preservePosition = false) {
  const display = displayFrames(frames, stream, subagents);
  streamEntry = undefined;
  if (!display.length) {
    showEmpty('这段会话还没有消息。');
    return;
  }
  const offset = transcript.scrollTop;
  const follow = !preservePosition && transcript.scrollHeight - transcript.clientHeight - offset < 28;
  const top = transcript.getBoundingClientRect().top;
  const existing = Array.from(messages.children);
  const anchor = follow ? null : existing.find((el) => el.dataset.frame && el.getBoundingClientRect().bottom > top);
  const anchorTop = anchor?.getBoundingClientRect().top;
  const nodes = new Map(existing.map((el) => [el.dataset.frame, el]));
  let cursor = messages.firstElementChild;
  for (const frame of display) {
    const key = String(frame.id);
    const entry = nodes.get(key) || createFrame(frame);
    if (key === 'stream') streamEntry = entry;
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

function renderStreamOnly(stream) {
  const frame = streamingFrame(stream);
  const follow = nearLatest();
  if (!frame) {
    streamEntry?.remove();
    streamEntry = undefined;
    if (!messages.firstElementChild) showEmpty('这段会话还没有消息。');
  } else {
    if (!streamEntry || streamEntry.parentElement !== messages) {
      if (messages.firstElementChild?.classList.contains('empty')) messages.firstElementChild.remove();
      streamEntry = createFrame(frame);
      const last = messages.lastElementChild;
      messages.insertBefore(streamEntry, last?.dataset.frame === 'subagents' ? last : null);
    }
    updateFrame(streamEntry, frame);
  }
  if (follow) transcript.scrollTop = transcript.scrollHeight;
}

function isDurableFrame(frame) {
  return /^\d+:/.test(frame.id);
}

function retainPreviousFrames(frames) {
  if (!liveTranscript) return;
  const incoming = new Set(frames.map((frame) => frame.id));
  for (const frame of liveTranscript.frames) {
    if (isDurableFrame(frame) && !incoming.has(frame.id)) retainedFrames.set(frame.id, frame);
  }
  for (const id of incoming) retainedFrames.delete(id);
}

function renderTranscript(preservePosition = false) {
  if (!liveTranscript) return;
  const { frames, stream, subagents } = liveTranscript;
  const merged = [...new Map([...olderFrames, ...retainedFrames.values(), ...frames]
    .map((frame) => [frame.id, frame])).values()];
  if (olderFrames.length || retainedFrames.size) {
    const durable = merged.filter(isDurableFrame).sort((a, b) => Number.parseInt(a.id, 10) - Number.parseInt(b.id, 10));
    let index = 0;
    for (let i = 0; i < merged.length; i += 1) {
      if (isDurableFrame(merged[i])) merged[i] = durable[index++];
    }
  }
  renderFrames(merged, stream, subagents, preservePosition);
}

function updateHistoryControls() {
  historyControls.hidden = olderBefore === null && !olderFrames.length;
  loadOlder.hidden = olderBefore === null;
  loadOlder.disabled = Boolean(historyRequest);
  loadOlder.textContent = historyRequest ? '正在加载…' : '加载更早消息';
}

async function loadEarlierHistory() {
  if (olderBefore === null || historyRequest || !sessionId) return;
  const before = olderBefore;
  const id = sessionId;
  const request = {};
  historyRequest = request;
  historyStatus.textContent = '';
  updateHistoryControls();
  try {
    const result = await bridge.history(id, before);
    if (historyRequest !== request || sessionId !== id) return;
    if (result?.ok === false || result?.sessionId !== id || !Array.isArray(result.frames)) {
      throw new Error(result?.message || '加载失败，请重试');
    }
    olderBefore = Number.isSafeInteger(result.olderBefore) && result.olderBefore > 0 && result.olderBefore < before ? result.olderBefore : null;
    olderFrames = [...result.frames.map((frame) => ({ ...frame, historyBefore: before })), ...olderFrames];
    renderTranscript(true);
    updateLatestButton();
    historyStatus.textContent = olderBefore === null ? '已到会话开头' : '';
  } catch (error) {
    if (historyRequest === request) historyStatus.textContent = error.message || '加载失败，请重试';
  } finally {
    if (historyRequest === request) {
      historyRequest = undefined;
      updateHistoryControls();
    }
  }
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

function nearLatest() {
  return transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 28;
}

function lastResponse(frames) {
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    if (frames[index].kind === 'assistant') return frames[index].id;
  }
  return undefined;
}

function updateLatestButton() {
  const away = Boolean(sessionId && liveTranscript && !nearLatest());
  if (!away) unseenReply = false;
  latestControls.hidden = !away;
  document.body.dataset.away = away ? 'true' : 'false';
  const label = unseenReply ? '有新回复 · 回到最新' : '回到最新';
  if (jumpLatest.textContent !== label) jumpLatest.textContent = label;
}

function applySnapshot(snapshot) {
  if (snapshot.revision === revision && snapshot.transcriptRevision === liveTranscript?.transcriptRevision) return;
  revision = snapshot.revision;
  phase = snapshot.phase;
  const state = submission(sessionId);
  state.observed = new Map(snapshot.submissions || []);
  const retry = state.retry;
  if (!state.sending && retry) {
    const outcome = state.observed.get(retry.requestId);
    if (outcome === 'started' || outcome === 'queued') {
      acceptSubmission(sessionId, state, retry.requestId, retry.original);
    } else if (outcome === 'discarded') {
      state.retry = undefined;
      storeDraftItem('dsh-card-send:' + sessionId, undefined);
      state.error = '排队消息已取消，可以重新发送';
    }
  }
  for (const id of state.queued) {
    const outcome = state.observed.get(id);
    if (outcome === 'started' || outcome === 'discarded') state.queued.delete(id);
    if (outcome === 'discarded') state.error = '排队消息已取消';
  }
  renderApprovals(snapshot.approvals || []);
  const stream = snapshot.stream;
  const transcriptRevision = snapshot.transcriptRevision;
  const streamChanged = stream?.text !== liveTranscript?.stream?.text;
  if (liveTranscript && typeof transcriptRevision === 'string' && liveTranscript.transcriptRevision === transcriptRevision) {
    if (streamChanged && stream?.text && !nearLatest()) unseenReply = true;
    if (streamChanged) renderStreamOnly(stream);
    liveTranscript.stream = stream;
  } else {
    const frames = snapshot.frames || [];
    const reply = lastResponse(frames);
    if (liveTranscript && !nearLatest() && ((reply !== undefined && reply !== lastResponse(liveTranscript.frames)) ||
      (stream?.text && streamChanged))) unseenReply = true;
    retainPreviousFrames(frames);
    liveTranscript = { frames, stream, subagents: snapshot.subagents || [], transcriptRevision };
    renderTranscript();
  }
  updateLatestButton();
  const current = sessions.find((session) => session.id === sessionId);
  if (current && current.phase !== phase) {
    current.phase = phase;
    renderSessions();
  }
  updateComposer();
}

async function refreshSessions(epoch) {
  try {
    const result = await bridge.sessions(sessionId || undefined, selectionRevision);
    if (epoch !== requestEpoch) return;
    const connectionChanged = connected !== Boolean(result.connected);
    sessionServiceOffline = false;
    connected = Boolean(result.connected);
    selectionRevision = Number.isFinite(result.selectionRevision) ? result.selectionRevision : undefined;
    const next = result.sessions ?? [];
    const desktopId = typeof result.currentSessionId === 'string' ? result.currentSessionId : '';
    if (desktopId && !next.some((item) => item.id === desktopId)) {
      next.unshift({ id: desktopId, lastUser: result.sessionTitle || '', phase: 'idle' });
    }
    if (connectionChanged || JSON.stringify(next) !== JSON.stringify(sessions)) {
      sessions = next;
      renderSessions();
      renderMuteManager();
    }
    if (sessionId !== desktopId) {
      selectSession(desktopId);
    } else if (!sessionId) {
      showEmpty(sessions.length ? '请选择一条会话继续。' : '暂无会话。可返回主窗口开始对话。');
    }
    updateComposer();
    if (epoch === requestEpoch && sessionId) {
      if (watchingSessionEpoch !== epoch) {
        watchingSessionEpoch = epoch;
        void watchSession(epoch, sessionId, revision < 0, -1);
        void watchInteraction(epoch);
      }
      void refreshCurrentModel(sessionId);
    }
  } catch {
    if (epoch === requestEpoch) {
      sessionServiceOffline = true;
      connected = false;
      renderSessions();
      updateComposer();
      if (!sessionId) showEmpty('正在重连 DeepSeek Harness…');
    }
  } finally {
    if (epoch === requestEpoch && visible) {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void refreshSessions(epoch), selectionRevision === undefined ? 1100 : 80);
    }
  }
}

async function watchSession(epoch, id, readHistory, since = revision) {
  try {
    const next = readHistory ? await bridge.history(id) : await bridge.state(id, since);
    if (epoch !== requestEpoch) return;
    if (next.ok === false || !Array.isArray(next.frames) || (next.sessionId && next.sessionId !== id)) {
      throw new Error(next.message || '会话读取失败');
    }
    reading = false;
    applySnapshot(next);
    displayedCompletions = Array.isArray(next.unreadReplies) ? next.unreadReplies : [];
    if (submission(id).verifyFiles) void verifyAttachments(id);
    if (readHistory) {
      olderBefore = Number.isSafeInteger(next.olderBefore) && next.olderBefore > 0 ? next.olderBefore : null;
      updateHistoryControls();
      transcript.scrollTop = transcript.scrollHeight;
      updateLatestButton();
    }
    if (pendingSubagentSession === id) {
      const group = messages.querySelector('details.subagents');
      if (group) {
        pendingSubagentSession = undefined;
        group.open = true;
        group.scrollIntoView({ block: 'nearest' });
        group.querySelector('summary')?.focus({ preventScroll: true });
      }
    }
    requestAnimationFrame(reviewVisibleCompletions);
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

function isFollowedRun(task) {
  if (followedRun?.sessionId !== task.sessionId) return false;
  if (followedRun.runId === undefined) return true;
  if (task.runId !== undefined) return task.runId === followedRun.runId;
  return Boolean(followedRun.startedAt && followedRun.startedAt === task.startedAt);
}

function followedProgress(tasks, recent, now) {
  if (!followedRun || !currentProgress) return undefined;
  const active = tasks.find(isFollowedRun);
  if (active) {
    followedRun.runId ??= active.runId;
    followedRun.startedAt ||= active.startedAt || 0;
    return active;
  }
  const result = recent.find((task) => isFollowedRun(task) &&
    (task.phase === 'done' || task.phase === 'error') && now - task.finishedAt < 18_000 &&
    (task.runId !== undefined && followedRun.runId !== undefined ||
      task.finishedAt >= (followedRun.startedAt || followedRun.followedAt)));
  if (!result && !disconnectedAt) followedRun = undefined;
  return result;
}

function progressTasks(now) {
  const last = currentProgress?.task;
  const tasks = currentProgress?.tasks ?? (last && !last.finishedAt ? [last] : []);
  const latestResults = currentProgress?.recent ?? (last?.finishedAt ? [last] : []);
  const recent = latestResults.filter(
    (task) => now - task.finishedAt < 18_000 && (task.phase !== 'error' || !seenOutcomes.has(taskKey(task))),
  );
  const unread = (currentProgress?.unread ?? currentProgress?.failures ?? []).filter(
    (task) => !seenOutcomes.has(taskKey(task)),
  );
  const preferred = tasks.find((task) => task.sessionId === currentProgress?.preferredSessionId);
  const mirrors = currentProgress && Object.hasOwn(currentProgress, 'currentSession');
  const task = mirrors ? currentProgress.currentSession : (preferred ?? tasks[0] ?? recent[0] ?? unread[0] ?? null);
  const followed = followedProgress(tasks, latestResults, now);
  const pending = tasks.filter((item) => item.phase === 'waiting' || taskQuestionCount(item) || taskApprovals(item).length);
  const nextRequest = displayMode === 'pending'
    ? (pending.find((item) => item.sessionId === task?.sessionId) ?? pending[0]) : undefined;
  return { task: nextRequest ?? followed ?? task, tasks, pending, unread };
}

function hasUnreadOutcome(task) {
  const unread = currentProgress?.unread ?? currentProgress?.failures ?? [];
  return Boolean(
    task?.outcomeId && !seenOutcomes.has(taskKey(task)) && unread.some((item) => item.outcomeId === task.outcomeId),
  );
}

function acknowledgeOutcome(task) {
  if (!task?.outcomeId || seenOutcomes.has(task.outcomeId)) return;
  return markOutcomesRead({ sessionId: task.sessionId, outcomeId: task.outcomeId }, [task.outcomeId]);
}

async function markOutcomesRead(body, ids) {
  for (const id of ids) seenOutcomes.add(id);
  if (visible && !expanded) renderProgress();
  try {
    const result = await bridge.readOutcome(body);
    if (result?.ok) return;
  } catch {
    // An unconfirmed acknowledgement lets the badge return for retry.
  }
  for (const id of ids) seenOutcomes.delete(id);
  if (visible && !expanded) renderProgress();
}

function reviewVisibleCompletions() {
  if (!visible || !expanded || document.hidden || reading || !sessionId || document.querySelector('dialog[open]') ||
    outcomeReviewOnly || !displayedCompletions.length) return;
  const view = transcript.getBoundingClientRect();
  const ids = displayedCompletions.flatMap(([outcomeId, replyId]) => {
    if (typeof replyId !== 'string' || seenOutcomes.has(outcomeId)) return [];
    const reply = messages.querySelector('[data-frame="' + CSS.escape(replyId) + '"]')?.getBoundingClientRect();
    return reply && reply.height > 0 && reply.bottom > view.top && reply.bottom <= view.bottom + 2 ? [outcomeId] : [];
  });
  if (ids.length) void markOutcomesRead({ sessionId, outcomeIds: ids }, ids);
}

async function showOutcome(task) {
  const serial = ++outcomeReadSerial;
  outcomeTitle.textContent = task.phase === 'error' ? '失败回合' : '回合结果';
  outcomeContent.replaceChildren(node('p', 'empty', '正在读取这一轮的结果…'));
  if (!outcomeDialog.open) outcomeDialog.showModal();
  try {
    const result = await bridge.outcome(task.sessionId, task.outcomeId);
    if (serial !== outcomeReadSerial || !outcomeDialog.open) return;
    if (!result?.ok || !Array.isArray(result.frames)) throw new Error(result?.message || '暂时无法读取这一轮的结果');
    const replies = result.frames.map((frame) => {
      const entry = createFrame(frame);
      updateFrame(entry, frame, task);
      return entry;
    });
    if (result.error) replies.unshift(node('p', 'outcome-error', result.error));
    if (!replies.length) replies.push(node('p', 'empty', '这一轮已完成，没有生成回复。'));
    outcomeContent.replaceChildren(...replies);
    outcomeDialog.scrollTop = 0;
    requestAnimationFrame(() => {
      if (visible && expanded && !document.hidden && serial === outcomeReadSerial && outcomeDialog.open &&
        outcomeContent.getBoundingClientRect().height > 0) void acknowledgeOutcome(task);
    });
  } catch (error) {
    if (serial === outcomeReadSerial && outcomeDialog.open) {
      outcomeContent.replaceChildren(node('p', 'outcome-error', error.message || '暂时无法读取这一轮的结果'));
    }
  }
}

function taskQuestionCount(task) {
  if (Number.isSafeInteger(task?.waitingQuestions)) return task.waitingQuestions;
  return task?.phase === 'waiting' && !taskApprovals(task).length ? 1 : 0;
}

function reviewProgressTask(task, question = false) {
  if (!task || disconnectedAt || changingMode || listChanging) return;
  if (currentProgress?.desktopConnected === false) {
    if (question) void openProgressRequest({ sessionId: task.sessionId, question: true });
    return;
  }
  interactionAutoOpen = task.sessionId;
  void changeMode(true, task);
}

async function followProgress(task) {
  if (disconnectedAt || changingMode || listChanging) return;
  const current = currentProgress?.tasks?.find((item) => item.sessionId === task.sessionId && item.runId === task.runId);
  if (!current || !runningPhases.has(current.phase)) return;
  followedRun = { sessionId: current.sessionId, runId: current.runId, startedAt: current.startedAt, followedAt: Date.now() };
  void bridge.followTask?.(current).catch(() => {});
  renderProgress();
  await toggleProgressList(false);
  if (visible && !expanded && !progressUnfollow.hidden) progressUnfollow.focus({ preventScroll: true });
}

function renderProgressList(tasks) {
  if (!listOpen) return;
  const signature = JSON.stringify([
    progressListGroup,
    compactPrivacy,
    Boolean(disconnectedAt),
    currentProgress?.desktopConnected,
    currentProgress?.preferredSessionId,
    followedRun?.sessionId,
    followedRun?.runId,
    Boolean(mutingSession),
    tasks.map((task) => [
      taskKey(task),
      task.runId,
      task.lastUser,
      mutedUntil(task.sessionId),
      task.phase,
      taskQuestionCount(task),
      hasUnreadOutcome(task),
      taskApprovals(task).map(({ id, label }) => [id, label]),
    ]),
  ]);
  if (signature === listSignature) return;
  listSignature = signature;
  const focused = document.activeElement?.dataset.progressRow;
  if (!tasks.length) {
    progressRows.replaceChildren(node('li', 'progress-list-empty', '暂无' + progressGroups[progressListGroup].label));
    return;
  }
  progressRows.replaceChildren(
    ...tasks.map((task, index) => {
      const row = node('li');
      const taskLine = node('div', 'progress-list-line');
      const open = node('button', 'progress-row-target');
      open.type = 'button';
      open.dataset.progressRow = taskKey(task);
      const label = compactPrivacy ? '会话 ' + (index + 1) : sessionTitle({ id: task.sessionId, lastUser: task.lastUser });
      const title = node('span', 'progress-row-title', label);
      title.title = title.textContent;
      const phase = node('span', 'progress-row-phase', taskPhase(task));
      phase.dataset.phase = task.phase;
      const questions = taskQuestionCount(task);
      const openQuestionInHost = questions > 0 && currentProgress?.desktopConnected === false;
      open.disabled = Boolean(disconnectedAt) || (!task.outcomeId && !openQuestionInHost &&
        currentProgress?.desktopConnected === false && task.sessionId !== currentProgress.preferredSessionId);
      open.append(title, phase);
      open.addEventListener('click', () => openQuestionInHost ? reviewProgressTask(task, true) : void changeMode(true, task));
      taskLine.append(open);
      if (runningPhases.has(task.phase) && !isFollowedRun(task)) {
        const follow = node('button', 'progress-row-follow', '关注');
        follow.type = 'button';
        follow.disabled = Boolean(disconnectedAt);
        follow.dataset.progressRow = taskKey(task) + ':follow';
        follow.setAttribute('aria-label', '关注 ' + title.textContent);
        follow.addEventListener('click', () => void followProgress(task));
        taskLine.append(follow);
      }
      if (runningPhases.has(task.phase) && typeof bridge.setSessionMute === 'function') {
        const mute = node('button', 'progress-row-mute');
        mute.type = 'button';
        mute.dataset.progressRow = taskKey(task) + ':mute';
        paintMuteButton(mute, task.sessionId, true);
        mute.addEventListener('click', () => void changeSessionMute(task.sessionId));
        taskLine.append(mute);
      }
      if (hasUnreadOutcome(task)) {
        const clear = node('button', 'progress-row-clear', '清除提醒');
        clear.type = 'button';
        clear.setAttribute('aria-label', '清除结果提醒 ' + title.textContent);
        clear.addEventListener('click', () => {
          void acknowledgeOutcome(task);
        });
        taskLine.append(clear);
      }
      row.append(taskLine);
      if (questions > 0) {
        const questionLine = node('div', 'progress-list-approval');
        const text = node('span', 'progress-row-title', questions + ' 个问题待回答');
        const review = node('button', 'progress-row-review', openQuestionInHost ? '去 DSH 回答' : '回答问题');
        review.type = 'button';
        review.disabled = Boolean(disconnectedAt);
        review.dataset.progressRow = taskKey(task) + ':question';
        review.setAttribute('aria-label', '回答问题 · ' + title.textContent);
        review.addEventListener('click', () => reviewProgressTask(task, true));
        questionLine.append(text, review);
        row.append(questionLine);
      }
      for (const request of taskApprovals(task)) {
        const approvalLine = node('div', 'progress-list-approval');
        const label = node('span', 'progress-row-title', compactPrivacy ? '需要授权' : request.label || '需要授权');
        label.title = label.textContent;
        const review = node('button', 'progress-row-review', '去 DSH 处理');
        review.type = 'button';
        review.disabled = Boolean(disconnectedAt);
        review.dataset.progressRow = taskKey(task) + ':approval:' + request.id;
        review.setAttribute('aria-label', '去 DSH 处理 ' + label.textContent);
        review.addEventListener('click', () => void openProgressRequest({ sessionId: task.sessionId, approvalId: request.id }));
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
  const { task, tasks, pending, unread } = progressTasks(now);
  displayedProgressTask = task;
  const pendingCount = pending.reduce((count, item) => count + Math.max(1, taskQuestionCount(item) + taskApprovals(item).length), 0);
  displayedPendingCount = displayMode === 'pending' ? pendingCount : 0;
  progressUnfollow.hidden = !followedRun;
  progressCard.dataset.phase = disconnectedAt ? 'offline' : displayedPendingCount ? 'waiting' : task?.phase || 'idle';
  const phaseText = disconnectedAt ? '正在重连' : displayedPendingCount ? phases.waiting : task ? taskPhase(task) : progressConnected ? '空闲' : '正在连接';
  if (progressPhase.textContent !== phaseText) progressPhase.textContent = phaseText;
  progressElapsed.textContent = task?.startedAt
    ? elapsedText((task.finishedAt || disconnectedAt || now) - task.startedAt)
    : '';
  const primaryApprovals = taskApprovals(task);
  const desktopOffline = currentProgress?.desktopConnected === false;
  const primaryQuestion = taskQuestionCount(task) > 0 && !primaryApprovals.length;
  const singlePending = displayedPendingCount === 1;
  progressReview.hidden = Boolean(disconnectedAt) || (displayedPendingCount === 0 &&
    (task?.phase !== 'waiting' || primaryApprovals.length > 1 || (desktopOffline && !primaryQuestion)));
  progressReview.textContent = displayedPendingCount > 1 ? '查看待处理' :
    primaryApprovals.length ? (singlePending && desktopOffline ? '去 DSH 授权' : '处理授权') : desktopOffline ? '去 DSH 回答' : '回答问题';
  const hasProgress = task && (runningPhases.has(task.phase) || task.finishedAt);
  progressTitle.textContent = hasProgress && !compactPrivacy ? sessionTitle({ id: task.sessionId, lastUser: task.lastUser }) : '';
  progressTitle.title = progressTitle.textContent;
  const lists = {
    background: tasks.filter((item) => item.sessionId !== task?.sessionId && item.phase !== 'waiting'),
    pending,
    completed: unread.filter((item) => item.phase === 'done'),
    failed: unread.filter((item) => item.phase === 'error'),
  };
  for (const [key, group] of Object.entries(progressGroups)) {
    if (key === 'mutes') {
      const open = listOpen && progressListGroup === key;
      group.button.hidden = !muteSupported || (!sessionMutes.size && !open);
      group.button.textContent = sessionMutes.size ? group.chip + ' ' + sessionMutes.size : group.chip;
      group.button.title = group.label;
      group.button.setAttribute('aria-label', group.label + ' · ' + sessionMutes.size + ' 个会话');
      continue;
    }
    const count = key === 'pending' ? pendingCount : lists[key].length;
    group.button.hidden = count === 0;
    group.button.textContent = count ? group.chip + ' ' + count : '';
    group.button.title = count ? group.label + ' ' + count : '';
    group.button.setAttribute('aria-label', group.button.title);
  }
  const agents = task?.activeAgents ?? 0;
  progressSubagents.hidden = !agents;
  progressSubagents.textContent = agents ? '子代理 ' + agents : '';
  progressSubagents.title = agents ? agents + ' 个子代理运行中，展开查看' : '';
  progressTask.hidden = !progressTitle.textContent && !agents && Object.values(progressGroups).every(({ button }) => button.hidden);
  const idleState = progressConnected && !disconnectedAt && !displayedPendingCount && !followedRun &&
    (!task || (task.phase === 'idle' && !task.finishedAt)) && progressTask.hidden;
  progressCard.dataset.idle = idleState ? 'true' : 'false';
  document.body.dataset.idle = idleState ? 'true' : 'false';
  if (listOpen && progressListGroup === 'mutes') renderMuteManager();
  else renderProgressList(lists[progressListGroup]);
  let detail = progressConnected ? '等待新任务' : '连接 DeepSeek Harness';
  if (currentProgress?.desktopConnected) detail = '主界面未打开会话';
  if (task) {
    if (primaryApprovals.length > 1) detail = primaryApprovals.length + ' 条待授权，点开查看';
    else if (primaryApprovals.length) detail = primaryApprovals[0].label || '需要你确认后继续';
    else if (task.phase === 'waiting') detail = '等待你回答';
    else if (task.phase === 'thinking') detail = '正在分析任务';
    else if (task.phase === 'replying') detail = '正在生成回复';
    else if (task.phase === 'working')
      detail =
        task.activeTool ||
        (task.finishedTools ? '已处理 ' + task.finishedTools + ' 项工具调用' : '正在推进任务');
    else if (task.phase === 'error') detail = '展开查看任务详情';
    else if (task.phase === 'done') detail = '可展开查看结果';
    else if (!task.finishedAt) detail = '当前会话暂无运行任务';
    else detail = '任务已停止';
  }
  const desktopReconnecting = desktopOffline && desktopWindow === 'visible';
  if (displayedPendingCount > 1) detail = displayedPendingCount + ' 条待处理请求';
  if (disconnectedAt) detail = '连接中断，正在重试';
  else if (desktopReconnecting) detail = desktopConnectionMessage();
  else if (progressActionError) detail = progressActionError;
  progressDetail.hidden = compactPrivacy && !disconnectedAt && !desktopReconnecting && !progressActionError;
  if (compactPrivacy && !disconnectedAt && !desktopReconnecting) detail = progressActionError ? '操作失败' : '';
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
    const visibleKeys = new Set(
      [...(snapshot.unread ?? snapshot.failures ?? []), ...(snapshot.recent ?? [])].map(taskKey),
    );
    for (const key of seenOutcomes) if (!visibleKeys.has(key)) seenOutcomes.delete(key);
    progressConnected = true;
    disconnectedAt = 0;
    progressActionError = undefined;
    progressRevision = snapshot.revision;
    delay = 110;
  } catch {
    if (epoch !== requestEpoch) return;
    disconnectedAt ||= Date.now();
    progressRevision = -1;
  }
  renderProgress();
  if (visible && !expanded) pollTimer = setTimeout(() => void watchProgress(epoch), delay);
}

function applyListState(open) {
  listOpen = open;
  progressList.hidden = !open;
  document.body.dataset.progressList = open ? 'open' : 'closed';
  for (const [key, group] of Object.entries(progressGroups)) {
    group.button.setAttribute('aria-expanded', String(open && key === progressListGroup));
  }
  progressListHeading.textContent = progressGroups[progressListGroup].label;
  listSignature = '';
  muteListSignature = '';
  if (!open || progressListGroup !== 'mutes') progressMuteStatus.hidden = true;
}

async function toggleProgressList(open, group = progressListGroup) {
  if (listChanging || expanded || typeof bridge.setProgressList !== 'function') return;
  const wasMuteManager = listOpen && progressListGroup === 'mutes';
  if (open) progressListGroup = group;
  if (open && group === 'mutes') muteManagerFeedback = '';
  if (open && listOpen) {
    applyListState(true);
    renderProgress();
    progressList.scrollTop = 0;
    if (group === 'mutes') void refreshCompactMuteManager();
    return;
  }
  listChanging = true;
  const cycle = minimizeCycle;
  try {
    const actual = await bridge.setProgressList(open);
    if (cycle !== minimizeCycle) return;
    applyListState(actual);
    renderProgress();
    if (listOpen) {
      progressList.scrollTop = 0;
      progressListClose.focus({ preventScroll: true });
      if (group === 'mutes') void refreshCompactMuteManager();
    } else if (wasMuteManager) {
      const button = progressGroups.mutes.button;
      (button.hidden ? document.getElementById('expand') : button).focus({ preventScroll: true });
    }
  } catch {
    progressActionError = group === 'mutes' ? '无法打开静音管理' : '无法打开任务列表';
    renderProgress();
  } finally {
    listChanging = false;
  }
}

async function openProgressRequest(target) {
  if (disconnectedAt) return;
  try {
    const result = await bridge.openHost(target);
    if (result?.ok === false) throw new Error(result.message);
  } catch (error) {
    progressActionError = error.message || '无法打开待处理请求';
    renderProgress();
  }
}

async function requestDesktopSelection(id) {
  if (!id || switchingSession || sessionId === id || !visible) return;
  switchingSession = true;
  const cycle = minimizeCycle;
  const requested = sessions.find((session) => session.id === id);
  updateComposer();
  try {
    const result = await bridge.selectSession(id);
    if (!result?.ok || result.sessionId !== id) throw new Error(result?.message || '主界面未确认切换');
    sessionSwitchFailure = undefined;
    if (visible && expanded && cycle === minimizeCycle) selectSession(id);
  } catch (error) {
    if (expanded && cycle === minimizeCycle && sessionId !== id) {
      const reason = error.message || '无法切换主界面会话';
      sessionSwitchFailure = { id, message: requested ? sessionTitle(requested) + ' · ' + reason : reason };
    }
  } finally {
    switchingSession = false;
    updateComposer();
  }
}

async function changeMode(next, task) {
  if (changingMode || listChanging || !compactSupported || expanded === next) return;
  changingMode = true;
  const cycle = minimizeCycle;
  try {
    const actual = await bridge.setExpanded(next);
    if (cycle !== minimizeCycle) return;
    expanded = actual;
    document.body.dataset.mode = expanded ? 'expanded' : 'compact';
    if (!expanded) {
      closeModelPicker();
      closeInteraction();
      closeQueue();
      muteManager.close();
      interactionAutoOpen = undefined;
      pendingSubagentSession = undefined;
      outcomeDialog.close();
      outcomeReviewOnly = false;
    }
    if (expanded) {
      applyListState(false);
      if (task?.outcomeId && typeof bridge.outcome === 'function') {
        outcomeReviewOnly = true;
        restart();
        void showOutcome(task);
        return;
      }
      if (task && task.sessionId !== sessionId) {
        restart();
        await requestDesktopSelection(task.sessionId);
        return;
      }
    }
    restart();
  } catch {
    pendingSubagentSession = undefined;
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
  clearTimeout(interactionTimer);
  clearTimeout(pollTimer);
  clearInterval(progressClock);
  selectionRevision = undefined;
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
}

function selectSession(id) {
  if (id === sessionId) return;
  newSessionFeedback = undefined;
  closeModelPicker();
  closeInteraction();
  closeQueue();
  pendingInteraction = undefined;
  interactionOpen.hidden = true;
  modelReadSerial += 1;
  modelReading = '';
  selectedModel = undefined;
  lastUsedModel = undefined;
  sessionId = id;
  if (!id || sessionSwitchFailure?.id === id) sessionSwitchFailure = undefined;
  displayedCompletions = [];
  olderBefore = null;
  olderFrames = [];
  retainedFrames.clear();
  liveTranscript = undefined;
  streamEntry = undefined;
  updateLatestButton();
  historyRequest = undefined;
  historyStatus.textContent = '';
  updateHistoryControls();
  revision = -1;
  phase = 'idle';
  reading = Boolean(id);
  draft.value = draftValue(id);
  renderApprovals([]);
  showEmpty(id ? '正在读取会话…' : '请选择一条会话继续。');
  updateComposer();
  renderSessions();
  sessionsNode.querySelector('[aria-current="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  restart();
}

function acceptSubmission(id, state, requestId, original) {
  const sent = new Set(state.retry?.receipts);
  if (sent.size) saveAttachments(id, draftAttachments(id).filter((file) => !sent.has(file.receiptId)));
  state.retry = undefined;
  storeDraftItem('dsh-card-send:' + id, undefined);
  const outcome = state.observed.get(requestId);
  if (!outcome || outcome === 'queued') state.queued.add(requestId);
  state.error = outcome === 'discarded' ? '排队消息已取消' : undefined;
  if (draftValue(id) === original) {
    saveDraft(id, '');
    if (sessionId === id) draft.value = '';
  }
}

async function submit(event) {
  event.preventDefault();
  if (send.disabled) return;
  const text = draft.value.trim();
  const receipts = draftAttachments(sessionId).map((file) => file.receiptId);
  if (
    (!text && !receipts.length) ||
    !sessionId ||
    modelSwitchSession === sessionId ||
    !sessions.some((item) => item.id === sessionId)
  )
    return;
  const id = sessionId;
  const state = submission(id);
  if (state.sending || state.picking) return;
  const original = draft.value;
  newSessionFeedback = undefined;
  saveDraft(id, original);
  const same = state.retry?.text === text && JSON.stringify(state.retry.receipts) === JSON.stringify(receipts);
  const requestId = same ? state.retry.requestId : crypto.randomUUID();
  state.retry = { text, requestId, receipts, original };
  storeDraftItem('dsh-card-send:' + id, state.retry);
  state.error = undefined;
  state.sending = true;
  updateComposer();
  try {
    const result = await bridge.send({ sessionId: id, text, requestId, receipts });
    if (result.ok || ['started', 'queued'].includes(state.observed.get(requestId)))
      acceptSubmission(id, state, requestId, original);
    else {
      state.error = result.message || '发送失败';
      if (result.reason === 'attachment-expired') void verifyAttachments(id);
    }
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

function visibility(state) {
  const nativeState = state && typeof state === 'object' ? state : undefined;
  const next = nativeState ? nativeState.visible : state;
  const newMinimization = next && nativeState && shownMinimizeCycle !== nativeState.minimizeCycle;
  const layoutChanged = next && nativeState && (expanded !== nativeState.expanded || listOpen !== nativeState.listOpen);
  const privacyChanged = nativeState && compactPrivacy !== (nativeState.compactPrivacy === true);
  const nextDisplayMode = nativeState?.displayMode ?? 'background';
  const displayModeChanged = displayMode !== nextDisplayMode;
  displayMode = nextDisplayMode;
  const nextDesktopWindow = nativeState?.desktopWindow ?? 'visible';
  const desktopWindowChanged = desktopWindow !== nextDesktopWindow;
  desktopWindow = nextDesktopWindow;
  if (nativeState) compactPrivacy = nativeState.compactPrivacy === true;
  const outcome = next && nativeState?.expanded ? nativeState.outcome : undefined;
  if (visible === next && !newMinimization && !layoutChanged && !outcome) {
    if (visible && expanded && desktopWindowChanged) {
      updateDesktopStatus();
      updateInteraction();
    }
    if (visible && !expanded && (privacyChanged || desktopWindowChanged || displayModeChanged)) {
      renderProgress();
      if (privacyChanged && !compactPrivacy && listOpen && progressListGroup === 'mutes') void refreshCompactMuteManager();
    } else if (visible && expanded && privacyChanged) renderMuteManager();
    return;
  }
  const reopening = next && !visible;
  visible = next;
  if (reopening) void refreshSessionMutes();
  if (nativeState) minimizeCycle = nativeState.minimizeCycle;
  if (!visible) {
    outcomeDialog.close();
    outcomeReviewOnly = false;
    pendingSubagentSession = undefined;
    displayedCompletions = [];
    interactionAutoOpen = undefined;
    closeModelPicker();
    closeInteraction();
    closeQueue();
    muteManager.close();
    document.getElementById('image-preview')?.close();
  } else if (compactSupported && nativeState) {
    shownMinimizeCycle = nativeState.minimizeCycle;
    expanded = nativeState.expanded;
    document.body.dataset.mode = expanded ? 'expanded' : 'compact';
    if (!expanded || outcome) muteManager.close();
    applyListState(!expanded && nativeState.listOpen);
    if (reopening || newMinimization) {
      currentProgress = null;
      displayedProgressTask = null;
      progressConnected = false;
      disconnectedAt = 0;
      progressActionError = undefined;
    }
    if (newMinimization && sessionId) selectSession('');
    else restart();
    if (outcome && typeof bridge.outcome === 'function') {
      closeQueue();
      closeInteraction();
      closeModelPicker();
      document.getElementById('image-preview')?.close();
      interactionAutoOpen = undefined;
      outcomeReviewOnly = true;
      void showOutcome(outcome);
    }
    return;
  }
  restart();
}

sessionSwitchRetry.addEventListener('click', () => {
  if (sessionSwitchFailure) void requestDesktopSelection(sessionSwitchFailure.id);
});
sessionsNode.addEventListener('click', (event) => {
  const archive = event.target.closest('[data-archive-session]');
  if (archive) {
    void archiveSession(archive.dataset.archiveSession);
    return;
  }
  const tab = event.target.closest('[data-session]');
  if (!tab) return;
  outcomeReviewOnly = false;
  void requestDesktopSelection(tab.dataset.session);
  requestAnimationFrame(reviewVisibleCompletions);
  tab.scrollIntoView({ inline: 'nearest', block: 'nearest' });
});
sessionsNode.addEventListener(
  'wheel',
  (event) => {
    if (!event.deltaX && sessionsNode.scrollWidth > sessionsNode.clientWidth) {
      event.preventDefault();
      sessionsNode.scrollLeft += event.deltaY;
    }
  },
  { passive: false },
);
stopTurn.addEventListener('click', () => void requestStopTurn());
interactionOpen.addEventListener('click', openInteraction);
document.getElementById('interaction-close').addEventListener('click', closeInteraction);
interactionDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeInteraction();
});
interactionForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void submitInteraction();
});
newSessionButton.disabled = typeof bridge.newSession !== 'function';
newSessionButton.addEventListener('click', () => void startNewSession());
pickFilesButton.addEventListener('click', () => void pickAttachments());
composer.addEventListener('submit', submit);
composer.addEventListener('dragover', (event) => {
  if (!bridge.dropFiles || !Array.from(event.dataTransfer?.types ?? []).includes('Files')) return;
  event.preventDefault();
  composer.dataset.dropActive = String(!pickFilesButton.disabled);
  event.dataTransfer.dropEffect = pickFilesButton.disabled ? 'none' : 'copy';
});
composer.addEventListener('dragleave', (event) => {
  if (!composer.contains(event.relatedTarget)) delete composer.dataset.dropActive;
});
composer.addEventListener('drop', (event) => {
  delete composer.dataset.dropActive;
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  if (event.isTrusted && bridge.dropFiles && !pickFilesButton.disabled) void addDraftAttachments((id) => bridge.dropFiles(id));
});
draft.addEventListener('paste', (event) => {
  if (!event.isTrusted || !bridge.pasteImage || !Array.from(event.clipboardData?.items ?? [])
    .some((item) => item.kind === 'file' && /^image\/(?:png|jpeg|gif|webp)$/.test(item.type))) return;
  event.preventDefault();
  if (!pickFilesButton.disabled) void addDraftAttachments((id) => bridge.pasteImage(id));
});
modelTrigger.addEventListener('click', () => void openModelPicker());
document.getElementById('model-close').addEventListener('click', closeModelPicker);
modelPicker.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeModelPicker();
});
modelOptions.addEventListener('change', renderModelEfforts);
modelEffort.addEventListener('change', updateModelPickerControls);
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
    const state = submission(sessionId);
    if (state.restoringQueue) {
      draft.value = draftValue(sessionId);
      return;
    }
    newSessionFeedback = undefined;
    state.error = undefined;
    saveDraft(sessionId, draft.value);
  }
  updateComposer();
});
draft.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    composer.requestSubmit();
  }
});
document.getElementById('open').addEventListener('click', () => openHost());
document.getElementById('expand').addEventListener('click', () => {
  const target = followedRun && displayedProgressTask && isFollowedRun(displayedProgressTask) ? displayedProgressTask : undefined;
  const canOpenTarget = target?.outcomeId || (!disconnectedAt && currentProgress?.desktopConnected !== false);
  void changeMode(true, canOpenTarget ? target : undefined);
});
progressUnfollow.addEventListener('click', () => {
  followedRun = undefined;
  void bridge.followTask?.(null).catch(() => {});
  renderProgress();
  document.getElementById('expand').focus({ preventScroll: true });
});
document.getElementById('collapse').addEventListener('click', () => void changeMode(false));
document.getElementById('compact-close').addEventListener('click', () => void bridge.dismiss());
progressReview.addEventListener('click', () => {
  if (displayedPendingCount > 1) {
    void toggleProgressList(!listOpen || progressListGroup !== 'pending', 'pending');
    return;
  }
  const task = displayedProgressTask;
  const approvals = taskApprovals(task);
  if (task && displayedPendingCount === 1 && approvals.length === 1 && currentProgress?.desktopConnected === false) {
    void openProgressRequest({ sessionId: task.sessionId, approvalId: approvals[0].id });
    return;
  }
  reviewProgressTask(task, taskQuestionCount(task) > 0 && !approvals.length);
});
progressSubagents.addEventListener('click', () => {
  if (!displayedProgressTask || changingMode || listChanging) return;
  pendingSubagentSession = displayedProgressTask.sessionId;
  void changeMode(true, displayedProgressTask);
});
for (const [key, group] of Object.entries(progressGroups)) {
  group.button.addEventListener('click', () => void toggleProgressList(!listOpen || progressListGroup !== key, key));
}
document.getElementById('outcome-close').addEventListener('click', () => outcomeDialog.close());
outcomeDialog.addEventListener('close', () => { outcomeReadSerial += 1; });
document.addEventListener('close', (event) => {
  if (event.target instanceof HTMLDialogElement) requestAnimationFrame(reviewVisibleCompletions);
}, true);
transcript.addEventListener('pointerdown', () => { outcomeReviewOnly = false; });
transcript.addEventListener('wheel', () => { outcomeReviewOnly = false; }, { passive: true });
transcript.addEventListener('keydown', () => { outcomeReviewOnly = false; });
sessionMute.addEventListener('click', () => void changeSessionMute(sessionId));
muteManagerOpen.addEventListener('click', openMuteManager);
muteManagerClose.addEventListener('click', () => muteManager.close());
muteManager.addEventListener('close', () => {
  if (!muteManager.open) clearInterval(muteCountdown);
});
queueOpen.addEventListener('click', openQueue);
document.getElementById('queue-close').addEventListener('click', closeQueue);
queueDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeQueue();
});
jumpLatest.addEventListener('click', () => {
  outcomeReviewOnly = false;
  transcript.scrollTop = transcript.scrollHeight;
  transcript.focus({ preventScroll: true });
  updateLatestButton();
  requestAnimationFrame(reviewVisibleCompletions);
});
loadOlder.addEventListener('click', () => void loadEarlierHistory());
transcript.addEventListener('scroll', () => {
  updateLatestButton();
  reviewVisibleCompletions();
}, { passive: true });
progressListClose.addEventListener('click', () => void toggleProgressList(false));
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
const RESIZE_CURSORS = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
};
function edgeAtViewport(x, y) {
  // The open task list fills the compact window down to its bottom edge; edge
  // resizing there would steal clicks and fight the main process's fixed height.
  if (listOpen) return '';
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
  delete document.body.dataset.resizing;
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
const DRAG_INTERACTIVE = 'button, a, input, textarea, select, [role="button"]';
function dragZone(target) {
  if (!target || !target.closest) return false;
  if (target.closest(DRAG_INTERACTIVE)) return false;
  return Boolean(target.closest('.titlebar, .progress-card'));
}
document.addEventListener(
  'pointerdown',
  (event) => {
    if (event.button !== 0 || listOpen) return;
    const grip = Boolean(event.target?.closest?.('#resize-grip'));
    let edge = grip ? 'se' : edgeAtViewport(event.clientX, event.clientY);
    // 标题栏/进度卡优先当作拖动区：只有贴左/右边 4px 才让位给缩放，
    // 上边缘（n/ne/nw）在标题栏内一律不缩放，否则用户想拖窗口会变成改大小。
    if (!grip && dragZone(event.target) && edge) {
      const nearSide = event.clientX <= 4 || event.clientX >= window.innerWidth - 5;
      if (edge.includes('n') || !nearSide) edge = '';
    }
    if (edge) {
      resizeEdge = edge;
      document.body.dataset.resizing = 'true';
      try {
        document.documentElement.setPointerCapture(event.pointerId);
      } catch (e) {}
      interactiveOn = true;
      if (typeof bridge.setInteractive === 'function') bridge.setInteractive(true);
      if (typeof bridge.cardResizeStart === 'function') bridge.cardResizeStart(edge, event.screenX, event.screenY);
      event.preventDefault();
      return;
    }
    if (!dragZone(event.target)) return;
    dragActive = true;
    try {
      document.documentElement.setPointerCapture(event.pointerId);
    } catch (e) {}
    interactiveOn = true;
    if (typeof bridge.setInteractive === 'function') bridge.setInteractive(true);
    if (typeof bridge.cardDragStart === 'function') bridge.cardDragStart(event.clientX, event.clientY);
    event.preventDefault();
  },
  true,
);
window.addEventListener(
  'pointermove',
  () => {
    if (!dragActive) return;
    if (typeof bridge.cardDragMove === 'function') bridge.cardDragMove();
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
    try {
      document.documentElement.releasePointerCapture(event.pointerId);
    } catch (e) {}
    stopResize();
    stopDrag();
  },
  true,
);
// 窗口在指针下被 setBounds 改尺寸时 Chromium 可能发 pointercancel；这里不中断，
// 只等 pointerup（已做 pointer capture），否则缩放/拖动只能走几像素。
window.addEventListener('pointercancel', () => {}, true);
window.addEventListener(
  'blur',
  () => {
    stopResize();
    stopDrag();
  },
  true,
);
document.addEventListener(
  'pointerleave',
  () => {
    // 缩放/拖动期间鼠标可能短暂越过旧窗口边界，此时不能切回点击穿透，
    // 否则窗口向外扩大后收不到 pointerup，表现为外拉停住或松手后仍跟着走。
    if (resizeEdge || dragActive) return;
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
