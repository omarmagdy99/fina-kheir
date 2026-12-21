/**
 * لجنة الطلائع — إدارة القطاعات (الكيان وعملياته الخمسة)
 * =============================================================================
 * القطاع كيان مكلَّف بحاله: بياخد تكليفات وبيجمّع نقط على لوحة ترتيب خاصة بيه،
 * لكنه مابيحضرش اجتماعات — الحضور شخصي للأفراد فقط (tl_attendance).
 *
 * قواعد العمل:
 *   • كل قطاع له مسؤول (leader_id) من مستخدمي tl_users، ويجوز إنشاؤه بدونه (NULL).
 *   • مسؤول القطاع هو الوحيد من أفراد القطاع اللي يقدر ينفّذ تكليفاته (يغيّر حالتها).
 *   • تكليفات القطاع بتظهر لمسؤوله في «تكليفاتي» (myAssignments) ممتزجة مع تكليفاته الشخصية.
 *   • إدارة القطاعات (إضافة/تعديل/تفعيل/ترتيب) تحت صلاحية p_manage_users.
 *   • مفيش حذف للقطاع (deleteSector) لأن القاعدة بتمنع حذف قطاع ارتبط بتكليفات،
 *     والبديل المعتمد هو إيقاف التفعيل عبر setSectorActive زي المستخدمين بالظبط.
 * =============================================================================
 */

import { updateRow, insertRow, orNull } from './db.js';
import {
  fail, yes, bit, nowIso, isoOf, newId, cleanName, checkFresh,
} from './util.js';

/* ═══════════════════════════════════════════════════════════════════════════
   العمليات الخمسة
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * استعراض القطاعات — مفتوحة لأي مستخدم مسجّل.
 * أسماء القطاعات غير حساسة، وأي شخص بيعمل تكليف محتاج يختار القطاع.
 * المعاملات: { include_inactive? }
 */
export async function act_listSectors(ctx) {
  const incInactive = yes(ctx.body && ctx.body.include_inactive);
  let sql = `
    SELECT 
      s.id, s.name, s.code, s."order", s.active, s.leader_id,
      s.created_at, s.updated_at,
      u.name AS leader_name,
      (SELECT COUNT(*) FROM tl_users WHERE sector_id = s.id) AS member_count
    FROM tl_sectors s
    LEFT JOIN tl_users u ON u.id = s.leader_id
  `;
  if (!incInactive) {
    sql += ' WHERE s.active = 1';
  }
  sql += ' ORDER BY s."order" ASC, s.created_at ASC';

  const rows = await ctx.db.all(sql);
  return { sectors: rows.map(sectorOut) };
}

/**
 * إضافة قطاع جديد: اسم + كود اختياري + مسؤول اختياري.
 * الصلاحية: p_manage_users
 */
export async function act_addSector(ctx) {
  const name = cleanName(ctx.body && ctx.body.name);
  if (!name) throw fail('NO_NAME', 'اكتب اسم القطاع');

  /* الاسم فريد */
  if (await ctx.db.one('SELECT id FROM tl_sectors WHERE name = ?', name)) {
    throw fail('DUP_NAME', 'اسم القطاع متسجّل بالفعل');
  }

  /* الكود اختياري ولكن فريد إن وُجد */
  const code = orNull(cleanName(ctx.body && ctx.body.code));
  if (code !== null) {
    if (await ctx.db.one('SELECT id FROM tl_sectors WHERE code = ?', code)) {
      throw fail('DUP_CODE', 'الكود ده متسجّل بالفعل لقطاع تاني');
    }
  }

  /* المسؤول إن حُدد لازم يكون مستخدم موجود ومفعَّل */
  let leaderId = null;
  const rawLeader = ctx.body && ctx.body.leader_id;
  if (rawLeader !== undefined && rawLeader !== null && String(rawLeader).trim() !== '') {
    leaderId = String(rawLeader).trim();
    const leader = await ctx.db.one('SELECT id, active FROM tl_users WHERE id = ?', leaderId);
    if (!leader) throw fail('NO_USER', 'المستخدم مش موجود');
    if (!yes(leader.active)) throw fail('INACTIVE', 'المستخدم موقوف');
  }

  const now = nowIso();
  const nextOrder = Number(await ctx.db.val('SELECT MAX("order") FROM tl_sectors') || 0) + 1;

  const row = {
    id: newId('sec'),
    name,
    code,
    "order": nextOrder,
    active: 1,
    leader_id: leaderId,
    created_at: now,
    updated_at: now,
  };

  try {
    await insertRow(ctx.db, 'tl_sectors', row);
  } catch (e) {
    const msg = String(e.message || '');
    if (msg.includes('tl_sectors.name') || (msg.includes('UNIQUE') && msg.includes('name'))) {
      throw fail('DUP_NAME', 'اسم القطاع متسجّل بالفعل');
    }
    if (msg.includes('tl_sectors.code') || (msg.includes('UNIQUE') && msg.includes('code'))) {
      throw fail('DUP_CODE', 'الكود ده متسجّل بالفعل لقطاع تاني');
    }
    if (msg.includes('UNIQUE')) {
      throw fail('DUP_NAME', 'اسم القطاع أو الكود متسجّل بالفعل');
    }
    throw e;
  }

  return { sector: await getSectorOut(ctx, row.id) };
}

/**
 * تعديل بيانات القطاع (الاسم، الكود، مسؤول القطاع).
 * تمرير leader_id: null بيفضّي المسؤول صراحة.
 * الصلاحية: p_manage_users مع قفل تفاؤلي expected_updated_at.
 */
export async function act_updateSector(ctx) {
  const s = await mustSector(ctx, ctx.body && ctx.body.id);
  checkFresh(s.updated_at, ctx.body && ctx.body.expected_updated_at);

  const patch = { updated_at: nowIso() };

  if (ctx.body && ctx.body.name !== undefined) {
    const name = cleanName(ctx.body.name);
    if (!name) throw fail('NO_NAME', 'اكتب اسم القطاع');
    if (name !== s.name) {
      const clash = await ctx.db.one(
        'SELECT id FROM tl_sectors WHERE name = ? AND id != ?', name, s.id);
      if (clash) throw fail('DUP_NAME', 'اسم القطاع متسجّل بالفعل');
      patch.name = name;
    }
  }

  if (ctx.body && ctx.body.code !== undefined) {
    const code = orNull(cleanName(ctx.body.code));
    if (code !== null && code !== s.code) {
      const clash = await ctx.db.one(
        'SELECT id FROM tl_sectors WHERE code = ? AND id != ?', code, s.id);
      if (clash) throw fail('DUP_CODE', 'الكود ده متسجّل بالفعل لقطاع تاني');
    }
    patch.code = code;
  }

  if (ctx.body && ctx.body.leader_id !== undefined) {
    if (ctx.body.leader_id === null || String(ctx.body.leader_id).trim() === '') {
      patch.leader_id = null;
    } else {
      const leaderId = String(ctx.body.leader_id).trim();
      const leader = await ctx.db.one('SELECT id, active FROM tl_users WHERE id = ?', leaderId);
      if (!leader) throw fail('NO_USER', 'المستخدم مش موجود');
      if (!yes(leader.active)) throw fail('INACTIVE', 'المستخدم موقوف');
      patch.leader_id = String(leader.id);
    }
  }

  try {
    await updateRow(ctx.db, 'tl_sectors', patch, 'id', s.id);
  } catch (e) {
    const msg = String(e.message || '');
    if (msg.includes('tl_sectors.name') || (msg.includes('UNIQUE') && msg.includes('name'))) {
      throw fail('DUP_NAME', 'اسم القطاع متسجّل بالفعل');
    }
    if (msg.includes('tl_sectors.code') || (msg.includes('UNIQUE') && msg.includes('code'))) {
      throw fail('DUP_CODE', 'الكود ده متسجّل بالفعل لقطاع تاني');
    }
    if (msg.includes('UNIQUE')) {
      throw fail('DUP_NAME', 'اسم القطاع أو الكود متسجّل بالفعل');
    }
    throw e;
  }

  /* نفس سبب `updateUser`: الاسم منسوخ في كل تكليف للقطاع */
  if (patch.name) {
    await ctx.db.run(
      "UPDATE tl_assignments SET assignee_name = ? WHERE assignee_kind = 'قطاع' AND sector_id = ?",
      patch.name, s.id);
  }

  return { sector: await getSectorOut(ctx, s.id) };
}

/**
 * تفعيل أو إيقاف قطاع (بديل الحذف).
 * الصلاحية: p_manage_users مع قفل تفاؤلي expected_updated_at.
 */
export async function act_setSectorActive(ctx) {
  const s = await mustSector(ctx, ctx.body && ctx.body.id);
  checkFresh(s.updated_at, ctx.body && ctx.body.expected_updated_at);

  const active = bit(yes(ctx.body && ctx.body.active));
  await updateRow(ctx.db, 'tl_sectors',
    { active, updated_at: nowIso() }, 'id', s.id);

  return { sector: await getSectorOut(ctx, s.id) };
}

/**
 * إعادة ترتيب القطاعات — بيستقبل مصفوفة المعرّفات بالترتيب الجديد.
 * توأم reorderItems للبنود بالظبط.
 * الصلاحية: p_manage_users
 */
export async function act_reorderSectors(ctx) {
  const ids = ctx.body && ctx.body.ids;
  if (!ids || !Array.isArray(ids)) throw fail('BAD_ORDER', 'الترتيب مش مظبوط');

  const rows = await ctx.db.all('SELECT id FROM tl_sectors');
  const own = new Set(rows.map((r) => String(r.id)));

  if (ids.length !== own.size || new Set(ids).size !== own.size) {
    throw fail('STALE_ORDER', 'القطاعات اتغيّرت من جهاز تاني — حدّث الشاشة وأعد الترتيب');
  }

  const now = nowIso();
  const stmts = [];
  for (let i = 0; i < ids.length; i++) {
    const id = String(ids[i]);
    if (!own.has(id)) throw fail('BAD_ORDER', 'قطاع مش موجود');
    stmts.push(ctx.db.prep(
      'UPDATE tl_sectors SET "order" = ?, updated_at = ? WHERE id = ?',
      i + 1, now, id));
  }
  await ctx.db.batch(stmts);

  return { ordered: ids.length };
}

/* ═══════════════════════════════════════════════════════════════════════════
   مساعدات
   ═══════════════════════════════════════════════════════════════════════════ */

export async function mustSector(ctx, id) {
  if (!id) throw fail('NO_ID', 'القطاع مش محدد');
  const s = await ctx.db.one('SELECT * FROM tl_sectors WHERE id = ?', String(id));
  if (!s) throw fail('NO_SECTOR', 'القطاع مش موجود');
  return s;
}

export async function getSectorOut(ctx, id) {
  const row = await ctx.db.one(`
    SELECT 
      s.id, s.name, s.code, s."order", s.active, s.leader_id,
      s.created_at, s.updated_at,
      u.name AS leader_name,
      (SELECT COUNT(*) FROM tl_users WHERE sector_id = s.id) AS member_count
    FROM tl_sectors s
    LEFT JOIN tl_users u ON u.id = s.leader_id
    WHERE s.id = ?
  `, String(id));
  if (!row) throw fail('NO_SECTOR', 'القطاع مش موجود');
  return sectorOut(row);
}

export function sectorOut(r) {
  return {
    id: String(r.id),
    name: String(r.name),
    code: r.code ? String(r.code) : null,
    order: Number(r.order || 0),
    active: yes(r.active),
    leader_id: r.leader_id ? String(r.leader_id) : null,
    leader_name: r.leader_name ? String(r.leader_name) : null,
    member_count: Number(r.member_count || 0),
    created_at: isoOf(r.created_at),
    updated_at: isoOf(r.updated_at),
  };
}
