import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createFollowNotifications } from '../runtime/electron-helper/main/follow-notifications.js';

const now = Date.now();
const followed = { sessionId: 'followed', runId: 1, phase: 'working', startedAt: now, lastUser: 'private title' };
const unrelated = { ...followed, sessionId: 'other' };
const blocked = { ...followed, sessionId: 'muted' };
const approval = (task, id) => ({ ...task, phase: 'waiting', approvals: [{ id }] });
let tasks = [followed, unrelated];
let options = { notificationMode: 'followed', pauseUntil: now + 30 * 60_000, privacy: true };
let polls = 0;
const sent = [];
const notifications = createFollowNotifications({
  settings: () => options,
  readProgress: async () => ({ revision: ++polls, tasks, recent: [] }),
  notify: (toast, target) => sent.push({ toast, target }),
  isMuted: (id) => id === 'muted',
});

async function waitFor(assertion) {
  for (let attempt = 0; attempt < 60 && !assertion(); attempt++) await delay(30);
  assert.ok(assertion(), 'notification or poll was not observed');
}

try {
  notifications.refreshSettings();
  notifications.setTarget(followed);
  await waitFor(() => polls >= 2);
  tasks = [approval(followed, 'follow-approval'), approval(unrelated, 'other-approval')];
  await waitFor(() => sent.length > 0);
  const followedNotice = { toast: { title: '关注任务需要授权', body: '' }, target: { sessionId: 'followed', approvalId: 'follow-approval' } };
  assert.deepEqual(sent, [followedNotice]);
  const previous = polls;
  await waitFor(() => polls >= previous + 2);
  assert.deepEqual(sent, [followedNotice]);

  tasks = [approval(unrelated, 'important-approval'), approval(blocked, 'muted-approval')];
  options = { ...options, notificationMode: 'important' };
  notifications.refreshSettings();
  await waitFor(() => sent.length >= 2);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { toast: { title: '待授权', body: '' }, target: { sessionId: 'other', approvalId: 'important-approval' } });
  options = { ...options, pauseUntil: null };
  notifications.refreshSettings();
  const beforeResume = polls;
  await waitFor(() => polls >= beforeResume + 2);
  assert.equal(sent.length, 2);

  options = { ...options, notificationMode: 'off' };
  notifications.refreshSettings();
  tasks = [approval(followed, 'disabled-approval')];
  await delay(220);
  assert.equal(sent.length, 2);
  console.log('PASS followed approvals notify once, display pause leaves Windows alerts active, session mute and privacy remain effective');
} finally {
  notifications.dispose();
}
