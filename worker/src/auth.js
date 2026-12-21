/**
 * لجنة الطلائع — المصادقة والجلسات (توأم `01-auth.gs`)
 * =============================================================================
 * التدفق زي ما هو بالحرف: المدير بيضيف الفرد وبيحطله باسورد مؤقت، والفرد
 * بيدخل بيه، والتطبيق بيجبره يغيّره قبل أي شاشة تانية.
 * مفيش تسجيل ذاتي ومفيش استرجاع ذاتي للباسورد.
 * =============================================================================
 */

import { updateRow, insertRow, s } from './db.js';
import {
  hashPassword, passwordPatch, tokenHash,
  PASS_MIN_LEN, SESSION_DAYS, MAX_FAILED, LOCK_MINUTES,
} from './password.js';
import {
  fail, yes, bit, nowIso, isoOf, newToken, newSalt,
  normPhone, isValidPhone, PERMS,
} from './util.js';

/* ═══════════════════════════════════════════════════════════════════════════
   التحقق من التوكن — قبل أي عملية محتاجة تسجيل دخول
   ═══════════════════════════════════════════════════════════════════════════ */

export async function requireAuth(ctx, token) {
  if (!token) throw fail('NO_TOKEN', 'لازم تسجّل دخول');

  const th = tokenHash(String(token));
  const sess = await ctx.db.one('SELECT * FROM tl_sessions WHERE token_hash = ?', th);
  if (!sess) throw fail('BAD_TOKEN', 'الجلسة مش صالحة — سجّل دخول تاني');

  if (new Date(sess.expires_at) < new Date()) {
    await ctx.db.run('DELETE FROM tl_sessions WHERE token_hash = ?', th);
    throw fail('EXPIRED', 'الجلسة انتهت — سجّل دخول تاني');
  }

  const u = await ctx.db.one('SELECT * FROM tl_users WHERE id = ?', sess.user_id);
  if (!u) throw fail('NO_USER', 'الحساب مش موجود');
  if (!yes(u.active)) throw fail('INACTIVE', 'الحساب موقوف — كلّم المدير');
  /* المدير مسح الباسورد وإحنا شغالين — الجلسة القديمة مالهاش لازمة */
  if (!u.pass_hash) throw fail('UNVERIFIED', 'الحساب لسه مالوش باسورد — كلّم المدير');

  /* last_seen مرة كل ساعة بس — كتابة على كل طلب كتابة مالهاش فايدة */
  const last = sess.last_seen ? new Date(sess.last_seen).getTime() : 0;
  if (Date.now() - last > 3600000) {
    await ctx.db.run('UPDATE tl_sessions SET last_seen = ? WHERE token_hash = ?',
      nowIso(), th);
  }

  return u;
}

/* ═══════════════════════════════════════════════════════════════════════════
   العمليات
   ═══════════════════════════════════════════════════════════════════════════ */

export async function act_login(ctx) {
  const phone = normPhone(ctx.body.phone);
  const password = String(ctx.body.password || '');
  const generic = 'الرقم أو الباسورد غلط';

  if (!isValidPhone(phone)) throw fail('BAD_CREDENTIALS', generic);

  const u = await ctx.db.one('SELECT * FROM tl_users WHERE phone = ?', phone);
  /* من غير باسورد = المدير لسه ما حطّهوش. نفس الرسالة العامة عن قصد —
     مانقولش لحد بره النظام إن الرقم ده موجود ولا لأ. */
  if (!u || !u.pass_hash) throw fail('BAD_CREDENTIALS', generic);
  if (!yes(u.active)) throw fail('INACTIVE', 'الحساب موقوف — كلّم المدير');

  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    const mins = Math.ceil((new Date(u.locked_until) - new Date()) / 60000);
    throw fail('LOCKED', 'الحساب مقفول ' + mins + ' دقيقة كمان بعد محاولات غلط');
  }

  if (hashPassword(password, u.salt, ctx.pepper) !== String(u.pass_hash)) {
    const left = await bumpFailed(ctx, u);
    if (left === 0) {
      throw fail('LOCKED',
        'محاولات كتير غلط — الحساب مقفول ' + LOCK_MINUTES + ' دقيقة');
    }
    throw fail('BAD_CREDENTIALS', generic + ' (فاضل ' + left + ' محاولات)');
  }

  await ctx.db.run(
    'UPDATE tl_users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
    nowIso(), u.id);
  await cleanupSessions(ctx);

  return { token: await issueSession(ctx, u.id), user: publicUser(u) };
}

export async function act_logout(ctx) {
  await ctx.db.run('DELETE FROM tl_sessions WHERE token_hash = ?',
    tokenHash(String(ctx.body.token || '')));
  return { done: true };
}

export async function act_me(ctx) {
  return { user: publicUser(ctx.user) };
}

/**
 * تغيير الباسورد — ده كمان الطريق الوحيد اللي بينزّل علم `must_change_password`
 * بتاع الباسورد المؤقت اللي المدير حطه.
 */
export async function act_changePassword(ctx) {
  const oldPass = String(ctx.body.old_password || '');
  const newPass = String(ctx.body.new_password || '');

  if (newPass.length < PASS_MIN_LEN) {
    throw fail('WEAK_PASS', 'الباسورد الجديد لازم ' + PASS_MIN_LEN + ' حروف على الأقل');
  }
  if (hashPassword(oldPass, ctx.user.salt, ctx.pepper) !== String(ctx.user.pass_hash)) {
    throw fail('BAD_CREDENTIALS', 'الباسورد الحالي غلط');
  }
  if (newPass === oldPass) {
    throw fail('SAME_PASS', 'اختار باسورد مختلف عن اللي كان');
  }

  const salt = newSalt();
  await updateRow(ctx.db, 'tl_users', {
    salt,
    pass_hash: hashPassword(newPass, salt, ctx.pepper),
    must_change_password: 0,
    updated_at: nowIso(),
  }, 'id', ctx.user.id);

  /* تغيير الباسورد معناه اطرد الأجهزة التانية */
  await dropSessionsForUser(ctx, ctx.user.id, String(ctx.body.token || ''));

  return { done: true };
}

/* ═══════════════════════════════════════════════════════════════════════════
   المحاولات الفاشلة
   ═══════════════════════════════════════════════════════════════════════════ */

/** بيزوّد عدّاد الفشل ويقفل عند الحد. بيرجّع المحاولات الفاضلة (0 = اتقفل) */
async function bumpFailed(ctx, u) {
  const failed = Number(u.failed_attempts || 0) + 1;

  if (failed >= MAX_FAILED) {
    await updateRow(ctx.db, 'tl_users', {
      failed_attempts: 0,
      locked_until: new Date(Date.now() + LOCK_MINUTES * 60000).toISOString(),
      updated_at: nowIso(),
    }, 'id', u.id);
    return 0;
  }

  await updateRow(ctx.db, 'tl_users', {
    failed_attempts: failed, updated_at: nowIso(),
  }, 'id', u.id);
  return MAX_FAILED - failed;
}

/* ═══════════════════════════════════════════════════════════════════════════
   الجلسات
   ═══════════════════════════════════════════════════════════════════════════ */

export async function issueSession(ctx, userId) {
  const token = newToken();

  await insertRow(ctx.db, 'tl_sessions', {
    token_hash: tokenHash(token),        // التوكن نفسه مابيتخزّنش أبدًا
    user_id: userId,
    created_at: nowIso(),
    expires_at: new Date(Date.now() + SESSION_DAYS * 86400000).toISOString(),
    last_seen: nowIso(),
  });

  return token;
}

export async function cleanupSessions(ctx) {
  await ctx.db.run('DELETE FROM tl_sessions WHERE expires_at < ?', nowIso());
}

export async function dropSessionsForUser(ctx, userId, keepToken) {
  if (keepToken) {
    await ctx.db.run(
      'DELETE FROM tl_sessions WHERE user_id = ? AND token_hash != ?',
      userId, tokenHash(keepToken));
  } else {
    await ctx.db.run('DELETE FROM tl_sessions WHERE user_id = ?', userId);
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   مساعدات
   ═══════════════════════════════════════════════════════════════════════════ */

/** الكائن اللي بيروح للواجهة — ⚠️ من غير pass_hash ولا salt */
export function publicUser(u) {
  const perms = {};
  for (const p of PERMS) perms[p] = yes(u[p]);

  return {
    id: u.id,
    name: u.name,
    phone: String(u.phone),
    sector_id: u.sector_id ? String(u.sector_id) : null,
    active: yes(u.active),
    verified: !!u.verified_at,
    /* الواجهة بتجبر الفرد يغيّر الباسورد المؤقت قبل أي شاشة تانية */
    must_change_password: yes(u.must_change_password),
    perms,
  };
}

export { passwordPatch, bit, isoOf, s };
