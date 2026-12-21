/**
 * لجنة الطلائع — إدارة المستخدمين وإعدادات النقط (توأم `03-users.gs`)
 * =============================================================================
 * كل الحواجز على السيرفر:
 *   • محدش يعدّل صلاحيات نفسه ولا يوقف نفسه ولا يغيّر باسورد نفسه من هنا.
 *   • لازم يفضل **مستخدم مفعَّل واحد على الأقل** عنده p_manage_users.
 *   • الرقم فريد — والقيد دلوقتي من القاعدة (`UNIQUE`) مش من فحص في الكود بس.
 *   • listUsers مابترجّعش pass_hash ولا salt.
 *   • الباسورد اللي المدير بيحطه **مؤقت دايمًا**.
 * =============================================================================
 */

import { updateRow, insertRow, orNull } from './db.js';
import { dropSessionsForUser } from './auth.js';
import { passwordPatch } from './password.js';
import {
  fail, yes, bit, nowIso, isoOf, newId, cleanName,
  normPhone, isValidPhone, checkFresh, PERMS,
} from './util.js';

/* إعدادات النقط — نفس DEFAULT_SETTINGS في 00-setup.gs */
export const POINT_SETTINGS = [
  ['pts_attend_first', 3],
  ['pts_attend_top', 2],
  ['attend_top_size', 3],
  ['pts_attend_present', 1],
  ['pts_attend_absent', 0],
  ['pts_task_ontime', 2],
  ['pts_task_late', 1],
  ['pts_task_missed', -1],
  /* تنفيذ تكليفات القطاعات — لوحة ترتيب مستقلة، فليها مفاتيحها.
     مفيش مفاتيح حضور للقطاع لأنه مابيحضرش أصلًا. */
  ['pts_sector_task_ontime', 2],
  ['pts_sector_task_late', 1],
  ['pts_sector_task_missed', -1],
];

/**
 * إعدادات الإشعارات — في **نفس جدول** `settings`.
 *
 * ليه مش جدول لوحده؟ لأن كل واحدة منهم عدد صحيح واحد، والعمليتين
 * `getSettings`/`setSettings` موجودتين ومحميّتين بـ `p_manage_users`
 * بالفعل. جدول تاني كان هيبقى تكرارًا بعمليتين جديدتين بلا مقابل.
 *
 *   notif_enabled            0/1  قفل عام — 0 بيوقّف كل الإشعارات فورًا
 *   notif_hour               0-23 ساعة التذكير اليومي **بتوقيت القاهرة**
 *   notif_before_days        0-90 يبدأ التذكير قبل الموعد بكام يوم
 *   notif_every_days         0-90 كل كام يوم يتكرر جوه النافذة (0 = مفيش)
 *   notif_overdue_every_days 0-90 كل كام يوم يتكرر بعد ما الموعد يفوت
 *   notif_on_new             0/1  إشعار فوري بالتكليف الجديد
 *   notif_on_due             0/1  إشعار يوم الموعد ويوم ما يفوت
 *   notif_on_comment         0/1  إشعار بالتعليق الجديد على تكليفك
 */
export const NOTIF_SETTINGS = [
  ['notif_enabled', 1],
  ['notif_hour', 8],
  ['notif_before_days', 3],
  ['notif_every_days', 1],
  ['notif_overdue_every_days', 1],
  ['notif_on_new', 1],
  ['notif_on_due', 1],
  ['notif_on_comment', 1],
];

export const AI_SETTINGS = [
  ['ai_enabled', 1],
  ['ai_daily_limit', 40],
];

/** كل المفاتيح المعروفة — التوجيه بيمشي على القائمة دي */
export const DEFAULT_SETTINGS = [...POINT_SETTINGS, ...NOTIF_SETTINGS, ...AI_SETTINGS];

/**
 * المدى المسموح لكل مفتاح: `[min, max]`.
 * أي مفتاح مش هنا بياخد مدى النقط الافتراضي (-50..50).
 */
const RANGES = {
  attend_top_size:          [1, 50],
  notif_enabled:            [0, 1],
  notif_on_new:             [0, 1],
  notif_on_due:             [0, 1],
  notif_on_comment:         [0, 1],
  notif_hour:               [0, 23],
  notif_before_days:        [0, 90],
  notif_every_days:         [0, 90],
  notif_overdue_every_days: [0, 90],
  ai_enabled:               [0, 1],
  ai_daily_limit:           [0, 500],
};

/* ═══════════════════════════════════════════════════════════════════════════
   المستخدمون
   ═══════════════════════════════════════════════════════════════════════════ */

export async function act_listUsers(ctx) {
  const rows = await ctx.db.all('SELECT * FROM tl_users');
  return {
    users: rows.map(adminUser),
    admins_count: await countAdmins(ctx, null),
  };
}

/** إضافة فرد: اسم + رقم + **باسورد مؤقت** (+ صلاحيات اختيارية) */
export async function act_addUser(ctx) {
  const name = cleanName(ctx.body.name);
  const phone = normPhone(ctx.body.phone);

  if (!name) throw fail('NO_NAME', 'اكتب اسم الفرد');
  if (!isValidPhone(phone)) {
    throw fail('BAD_PHONE', 'الرقم مش مظبوط — المفروض 11 رقم يبدأوا بـ 01');
  }
  if (await ctx.db.one('SELECT id FROM tl_users WHERE phone = ?', phone)) {
    throw fail('DUP_PHONE', 'الرقم ده متسجّل بالفعل لفرد تاني');
  }

  /* القطاع اختياري، وإن حُدد يجب التحقق من وجوده في القاعدة */
  let sectorId = null;
  const rawSector = ctx.body && ctx.body.sector_id;
  if (rawSector !== undefined && rawSector !== null && String(rawSector).trim() !== '') {
    sectorId = String(rawSector).trim();
    const sec = await ctx.db.one('SELECT id FROM tl_sectors WHERE id = ?', sectorId);
    if (!sec) throw fail('NO_SECTOR', 'القطاع مش موجود');
  }

  const now = nowIso();
  const row = {
    id: newId('usr'),
    name,
    phone,                                  // نص — والصفر البادئ محفوظ
    sector_id: sectorId,
    active: 1,
    created_at: now,
    updated_at: now,
  };

  /* بيرمي WEAK_PASS قبل أي كتابة — الصف مايتكتبش من غير باسورد */
  Object.assign(row, passwordPatch(ctx.body.password, ctx.pepper));
  applyPerms(row, ctx.body.perms);

  try {
    await insertRow(ctx.db, 'tl_users', row);
  } catch (e) {
    /* سباق: اتنين ضافوا نفس الرقم في نفس اللحظة — القاعدة هي الحكم */
    if (String(e.message || '').includes('UNIQUE')) {
      throw fail('DUP_PHONE', 'الرقم ده متسجّل بالفعل لفرد تاني');
    }
    throw e;
  }

  return { user: adminUser(await mustUser(ctx, row.id)) };
}

/** تعديل الاسم والرقم والقطاع. الصلاحيات ليها عملية لوحدها. */
export async function act_updateUser(ctx) {
  const u = await mustUser(ctx, ctx.body.id);
  checkFresh(u.updated_at, ctx.body.expected_updated_at);

  const patch = { updated_at: nowIso() };

  if (ctx.body.name !== undefined) {
    const name = cleanName(ctx.body.name);
    if (!name) throw fail('NO_NAME', 'اكتب اسم الفرد');
    patch.name = name;
  }

  if (ctx.body.phone !== undefined) {
    const phone = normPhone(ctx.body.phone);
    if (!isValidPhone(phone)) {
      throw fail('BAD_PHONE', 'الرقم مش مظبوط — المفروض 11 رقم يبدأوا بـ 01');
    }
    if (phone !== normPhone(u.phone)) {
      if (await ctx.db.one('SELECT id FROM tl_users WHERE phone = ?', phone)) {
        throw fail('DUP_PHONE', 'الرقم ده متسجّل بالفعل لفرد تاني');
      }
      patch.phone = phone;
    }
  }

  if (ctx.body.sector_id !== undefined) {
    if (ctx.body.sector_id === null || String(ctx.body.sector_id).trim() === '') {
      patch.sector_id = null;
    } else {
      const secId = String(ctx.body.sector_id).trim();
      const sec = await ctx.db.one('SELECT id FROM tl_sectors WHERE id = ?', secId);
      if (!sec) throw fail('NO_SECTOR', 'القطاع مش موجود');
      patch.sector_id = secId;
    }
  }

  if (ctx.body.reminder_on !== undefined) {
    patch.reminder_on = bit(ctx.body.reminder_on === true || ctx.body.reminder_on === 1);
  }

  try {
    await updateRow(ctx.db, 'tl_users', patch, 'id', u.id);
  } catch (e) {
    if (String(e.message || '').includes('UNIQUE')) {
      throw fail('DUP_PHONE', 'الرقم ده متسجّل بالفعل لفرد تاني');
    }
    throw e;
  }

  /* الاسم متخزّن نسخة في كل تكليف وتعليق (وقت الكتابة)، فمن غير ده
     التكليفات القديمة بتفضل بالاسم القديم. `updated_at` بتاعهم مابيتلمسش
     عن قصد: تغيير الاسم مش تعديل على التكليف ومايصحّش يطلّع 409 لحد فاتحه. */
  if (patch.name && patch.name !== u.name) {
    await ctx.db.run(
      "UPDATE tl_assignments SET assignee_name = ? WHERE assignee_kind = 'فرد' AND assignee_id = ?",
      patch.name, u.id);
    await ctx.db.run(
      'UPDATE tl_comments SET author_name = ? WHERE author_id = ?', patch.name, u.id);
  }

  return { user: adminUser(await mustUser(ctx, u.id)) };
}

/** ضبط الصلاحيات السبعة دفعة واحدة */
export async function act_setPerms(ctx) {
  const u = await mustUser(ctx, ctx.body.id);

  if (String(u.id) === String(ctx.user.id)) {
    throw fail('SELF_PERMS',
      'مش هتقدر تعدّل صلاحيات نفسك — خلّي مدير تاني يعملها');
  }
  checkFresh(u.updated_at, ctx.body.expected_updated_at);

  const perms = ctx.body.perms || {};

  /* آخر مدير مايتشلّش منه المفتاح */
  if (yes(u.p_manage_users) && !perms.p_manage_users &&
      (await countAdmins(ctx, u.id)) === 0) {
    throw fail('LAST_ADMIN',
      'ده آخر مدير — لازم يفضل واحد على الأقل عنده صلاحية إدارة المستخدمين');
  }

  const patch = { updated_at: nowIso() };
  applyPerms(patch, perms);
  await updateRow(ctx.db, 'tl_users', patch, 'id', u.id);

  return { user: adminUser(await mustUser(ctx, u.id)) };
}

/** إيقاف مؤقت أو إعادة تفعيل — من غير حذف */
export async function act_setActive(ctx) {
  const u = await mustUser(ctx, ctx.body.id);
  const active = !!ctx.body.active;

  if (!active) {
    if (String(u.id) === String(ctx.user.id)) {
      throw fail('SELF_INACTIVE', 'مش هتقدر توقف حسابك بنفسك');
    }
    if (yes(u.p_manage_users) && (await countAdmins(ctx, u.id)) === 0) {
      throw fail('LAST_ADMIN',
        'ده آخر مدير مفعَّل — لازم يفضل واحد على الأقل يقدر يدير المستخدمين');
    }
  }

  checkFresh(u.updated_at, ctx.body.expected_updated_at);

  await updateRow(ctx.db, 'tl_users',
    { active: bit(active), updated_at: nowIso() }, 'id', u.id);

  /* الإيقاف يطرد الأجهزة فورًا */
  if (!active) await dropSessionsForUser(ctx, u.id, null);

  return { user: adminUser(await mustUser(ctx, u.id)) };
}

/**
 * تعيين باسورد جديد لفرد — طريق الاسترجاع الوحيد لمن نسي باسورده.
 * الباسورد مؤقت زي بتاع الإضافة، وكل أجهزة الفرد القديمة بتتطرد.
 */
export async function act_setUserPassword(ctx) {
  const u = await mustUser(ctx, ctx.body.id);

  if (String(u.id) === String(ctx.user.id)) {
    throw fail('SELF_RESET',
      'مش هتقدر تغيّر باسورد نفسك من هنا — استخدم «تغيير الباسورد»');
  }
  checkFresh(u.updated_at, ctx.body.expected_updated_at);

  const patch = passwordPatch(ctx.body.password, ctx.pepper);
  patch.updated_at = nowIso();
  await updateRow(ctx.db, 'tl_users', patch, 'id', u.id);

  await dropSessionsForUser(ctx, u.id, null);

  return { user: adminUser(await mustUser(ctx, u.id)) };
}

/* ═══════════════════════════════════════════════════════════════════════════
   إعدادات النقط
   ═══════════════════════════════════════════════════════════════════════════ */

export async function act_getSettings(ctx) {
  return { settings: await readSettingsList(ctx) };
}

export async function act_setSettings(ctx) {
  const input = ctx.body.settings;
  if (!input || typeof input !== 'object') {
    throw fail('NO_SETTINGS', 'مفيش إعدادات في الطلب');
  }

  const now = nowIso();
  const by = ctx.user.name || ctx.user.id;
  const stmts = [];
  let touched = 0;

  for (const [key] of DEFAULT_SETTINGS) {
    if (input[key] === undefined || input[key] === null || input[key] === '') continue;

    const n = Number(input[key]);
    if (isNaN(n) || !isFinite(n) || Math.floor(n) !== n) {
      throw fail('BAD_VALUE', 'قيمة «' + key + '» لازم تكون رقم صحيح');
    }
    const [lo, hi] = RANGES[key] || [-50, 50];
    if (n < lo || n > hi) {
      throw fail('BAD_VALUE', 'قيمة «' + key + '» لازم بين ' + lo + ' و ' + hi);
    }

    stmts.push(ctx.db.prep(
      `INSERT INTO tl_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value,
           updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      key, n, now, by));
    touched++;
  }

  /* كلها في transaction واحدة — يا كلها يا ولا واحدة */
  await ctx.db.batch(stmts);
  ctx.settingsCache = null;

  return { saved: touched, settings: await readSettingsList(ctx) };
}

export async function readSettingsList(ctx) {
  const rows = await ctx.db.all('SELECT * FROM tl_settings');
  const have = {};
  for (const r of rows) {
    have[String(r.key).trim()] = {
      value: r.value,
      updated_at: isoOf(r.updated_at),
      updated_by: String(r.updated_by || ''),
    };
  }

  return DEFAULT_SETTINGS.map(([key, def]) => {
    const cur = have[key];
    const val = cur && cur.value !== '' && cur.value !== null && cur.value !== undefined
      ? Number(cur.value) : def;
    return {
      key,
      value: isNaN(val) ? def : val,
      default: def,
      updated_at: cur ? cur.updated_at : '',
      updated_by: cur ? cur.updated_by : '',
    };
  });
}

/** الإعدادات ككائن — بتتقرأ مرة واحدة للطلب */
export async function pointSettings(ctx) {
  if (!ctx.settingsCache) {
    const rows = await ctx.db.all('SELECT key, value FROM tl_settings');
    const map = {};
    for (const r of rows) map[String(r.key).trim()] = r.value;

    const num = (k, d) => {
      const v = map[k];
      if (v === undefined || v === null || v === '') return d;
      const n = Number(v);
      return isNaN(n) ? d : n;
    };

    ctx.settingsCache = {
      first: num('pts_attend_first', 3),
      top: num('pts_attend_top', 2),
      topSize: num('attend_top_size', 3),
      present: num('pts_attend_present', 1),
      absent: num('pts_attend_absent', 0),
      ontime: num('pts_task_ontime', 2),
      late: num('pts_task_late', 1),
      missed: num('pts_task_missed', -1),
      /* تنفيذ تكليفات القطاعات — المفاتيح متسجلة في tl_settings */
      sector_ontime: num('pts_sector_task_ontime', 2),
      sector_late: num('pts_sector_task_late', 1),
      sector_missed: num('pts_sector_task_missed', -1),
    };
  }
  return ctx.settingsCache;
}

/* ═══════════════════════════════════════════════════════════════════════════
   مساعدات
   ═══════════════════════════════════════════════════════════════════════════ */

/** شكل المستخدم في شاشة الإدارة — ⚠️ pass_hash و salt عمرها ما تخرج */
export function adminUser(u) {
  const perms = {};
  for (const p of PERMS) perms[p] = yes(u[p]);

  const lockedUntil = u.locked_until ? isoOf(u.locked_until) : '';

  return {
    id: u.id,
    name: u.name,
    phone: String(u.phone),
    sector_id: u.sector_id ? String(u.sector_id) : null,
    active: yes(u.active),
    /* «أكتيف» = يظهر في شاشة التذكير (غير تفعيل الحساب) */
    reminder_on: u.reminder_on === undefined || u.reminder_on === null ? true : yes(u.reminder_on),
    has_password: !!u.pass_hash,
    /* لسه ماغيّرش الباسورد المؤقت — يعني ما دخلش التطبيق ولا مرة */
    must_change_password: yes(u.must_change_password),
    locked: !!(lockedUntil && new Date(lockedUntil) > new Date()),
    locked_until: lockedUntil,
    perms,
    created_at: isoOf(u.created_at),
    updated_at: isoOf(u.updated_at),
  };
}

export async function mustUser(ctx, id) {
  if (!id) throw fail('NO_ID', 'المستخدم مش محدد');
  const u = await ctx.db.one('SELECT * FROM tl_users WHERE id = ?', String(id));
  if (!u) throw fail('NO_USER', 'المستخدم مش موجود');
  return u;
}

/** عدد المديرين المفعَّلين — مع استثناء واحد اختياري */
export async function countAdmins(ctx, excludeId) {
  const n = excludeId
    ? await ctx.db.val(
        'SELECT COUNT(*) FROM tl_users WHERE active = 1 AND p_manage_users = 1 AND id != ?',
        String(excludeId))
    : await ctx.db.val(
        'SELECT COUNT(*) FROM tl_users WHERE active = 1 AND p_manage_users = 1');
  return Number(n || 0);
}

/** بيكتب الصلاحيات السبعة كلها — الناقص في الطلب معناه «لا» */
export function applyPerms(target, perms) {
  const p = perms || {};
  for (const key of PERMS) {
    target[key] = bit(p[key] === true || p[key] === 'نعم' || p[key] === 1);
  }
  return target;
}
