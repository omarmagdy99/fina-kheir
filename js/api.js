// طبقة الاتصال بـ Google Apps Script
//
// كل الطلبات POST بصيغة text/plain — بيمنع الـ CORS preflight،
// وده مش تفصيلة: Apps Script مابيردش على طلب OPTIONS أصلًا.

import { WEB_APP_URL } from './config.js';
import { getToken, clearSession } from './store.js';
import { showGlobalLoader, hideGlobalLoader } from './ui.js';

export class ApiError extends Error {
  constructor({ code, message }) {
    super(message || 'حصل خطأ غير متوقع.');
    this.code = code || 'UNKNOWN';
  }
}

/** أكواد بتعني إن الجلسة راحت — بنطلّع المستخدم بره فورًا */
const SESSION_DEAD = ['NO_TOKEN', 'BAD_TOKEN', 'EXPIRED', 'INACTIVE', 'UNVERIFIED'];

let activeRequests = 0;

export async function call(action, payload = {}, { auth = true, silentLoader = false } = {}) {
  const body = { action, ...payload };
  if (auth) {
    const t = getToken();
    if (t) body.token = t;
  }

  if (!silentLoader) {
    activeRequests++;
    showGlobalLoader();
  }

  try {
    let res;
    try {
      res = await fetch(WEB_APP_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new ApiError({
        code: 'NETWORK',
        message: 'مفيش اتصال بالسيرفر. اتأكد من النت وجرّب تاني.'
      });
    }

    let json;
    try {
      json = await res.json();
    } catch {
      throw new ApiError({
        code: 'BAD_RESPONSE',
        message: 'رد غير مفهوم من السيرفر. اتأكد إن النشر متعمل صح.'
      });
    }

    if (json.status === 'error') {
      if (SESSION_DEAD.includes(json.code) && auth && getToken()) {
        clearSession();
        location.hash = '#/auth';
      }
      throw new ApiError(json);
    }

    return json.data;
  } finally {
    if (!silentLoader) {
      activeRequests--;
      if (activeRequests <= 0) {
        activeRequests = 0;
        hideGlobalLoader();
      }
    }
  }
}

export const api = {
  /* ---------- فحص ---------- */
  health:       ()                => call('health', {}, { auth: false }),

  /* ---------- المصادقة ---------- */
  login:      (phone, password) => call('login', { phone, password }, { auth: false }),
  logout:       ()                => call('logout'),
  me:           ()                => call('me'),
  changePassword: (oldPass, newPass) =>
    call('changePassword', { old_password: oldPass, new_password: newPass }),

  /* ---------- الإدارة ---------- */
  listUsers:  ()        => call('listUsers'),
  addUser:    (payload) => call('addUser', payload),
  updateUser: (payload) => call('updateUser', payload),

  setPerms: (id, perms, expected) =>
    call('setPerms', { id, perms, expected_updated_at: expected }),
  setActive: (id, active, expected) =>
    call('setActive', { id, active, expected_updated_at: expected }),
  setUserPassword: (id, password, expected) =>
    call('setUserPassword', { id, password, expected_updated_at: expected }),

  getSettings: ()         => call('getSettings'),
  setSettings: (settings) => call('setSettings', { settings }),

  /* ---------- القطاعات ---------- */
  listSectors:     (opts = {}) =>
    call('listSectors', typeof opts === 'boolean' ? { include_inactive: opts } : opts),
  addSector:       (payload) => call('addSector', payload),
  updateSector:    (payload) => call('updateSector', payload),
  setSectorActive: (id, active, expected) =>
    call('setSectorActive', { id, active, expected_updated_at: expected }),
  reorderSectors:  (ids) => call('reorderSectors', { ids }),

  /* ---------- الاجتماعات ---------- */
  listMeetings:  ()        => call('listMeetings'),
  getMeeting:    (id)      => call('getMeeting', { id }),
  createMeeting: (payload) => call('createMeeting', payload),
  updateMeeting: (payload) => call('updateMeeting', payload),
  deleteMeeting: (id)      => call('deleteMeeting', { id }),
  closeMeeting:  (id, expected) =>
    call('closeMeeting', { id, expected_updated_at: expected }),

  /* ---------- الحضور ---------- */
  setAttendance: (id, attendees, expected) =>
    call('setAttendance', { id, attendees, expected_updated_at: expected }),

  /* ---------- البنود ---------- */
  upsertItem:   (payload)      => call('upsertItem', payload),
  deleteItem:   (id)           => call('deleteItem', { id }),
  reorderItems: (meetingId, ids) =>
    call('reorderItems', { meeting_id: meetingId, ids }),
  setItemDiscussed: (id, discussed) =>
    call('setItemDiscussed', { id, discussed }),

  /* ---------- التكليفات ---------- */
  myAssignments:    ()        => call('myAssignments'),
  listAssignments:  ()        => call('listAssignments'),
  createAssignment: (payload) => call('createAssignment', payload),
  updateAssignment: (payload) => call('updateAssignment', payload),
  deleteAssignment: (id)      => call('deleteAssignment', { id }),
  /* doneOn (yyyy-MM-dd) = «اتنفذ يوم كذا»: للمدير بيتكتب على طول، وللفرد طلب اعتماد */
  setAssignmentStatus: (id, status, doneOn = '') =>
    call('setAssignmentStatus', doneOn ? { id, status, done_on: doneOn } : { id, status }),
  reviewDoneClaim: (id, approve) =>
    call('reviewDoneClaim', { id, approve: !!approve }),

  /* ---------- التعليقات ---------- */
  addComment: (assignmentId, body) =>
    call('addComment', { assignment_id: assignmentId, body }),
  deleteComment: (id) => call('deleteComment', { id }),

  /* ---------- الإشعارات ---------- */
  pushConfig: () => call('pushConfig'),
  savePushSubscription: (subscription, ua) =>
    call('savePushSubscription', { subscription, ua }),
  deletePushSubscription: ({ id = '', endpoint = '' } = {}) =>
    call('deletePushSubscription', { id, endpoint }),
  testPush: () => call('testPush'),

  /* ---------- التصدير ---------- */
  exportPdf: (id) => call('exportPdf', { id }),

  /* ---------- البحث ---------- */
  search: ({ q, from = '', to = '', status = '', sort = 'desc' }) =>
    call('search', { q, from, to, status, sort }),

  /* ---------- النقط ---------- */
  myPoints:    ({ from = '', to = '' } = {}) => call('myPoints', { from, to }),
  leaderboard: ({ from = '', to = '', mode = 'الاتنين', scope = 'users' } = {}) =>
    call('leaderboard', { from, to, mode, scope }),

  /* ---------- المساعد الذكي ---------- */
  aiRewrite: (text, style = '') => call('aiRewrite', { text, style }),
  aiChat: (messages) => call('aiChat', { messages }, { silentLoader: true }),
  runProposal: (action, payload) => {
    // القائمة البيضا دي متكررة في السيرفر والواجهة عن قصد للحماية
    const whitelist = Object.freeze(['createMeeting', 'updateMeeting', 'upsertItem', 'createAssignment', 'setAssignmentStatus', 'addComment', 'setItemDiscussed']);
    if (!whitelist.includes(action)) throw new Error('عملية غير مسموحة للمساعد.');
    return call(action, payload);
  },
};
