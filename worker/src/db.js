/**
 * لجنة الطلائع — طبقة الوصول لـ D1
 * =============================================================================
 * القديم كان بيقرأ التبويب كله في الذاكرة (`readTable_`) لأن الشيت مافيهوش
 * استعلامات. هنا كل حاجة SQL مفهرسة، لكن الدوال المساعدة اتسمّت بنفس
 * المنطق عشان الملفات اللي فوقها تفضل مقروءة زي القديم.
 *
 * القفل: الشيت كان محتاج `withLock_` لأنه مافيهوش transactions. D1 عنده:
 *   • قيود القاعدة (UNIQUE / CASCADE) بتمنع الحالات المستحيلة من الأساس
 *   • `db.batch()` بينفّذ العبارات في transaction واحدة
 *   • القفل التفاؤلي (`expected_updated_at`) لسه شغّال زي ما هو
 * =============================================================================
 */

export function makeDb(D1) {
  return {
    raw: D1,

    /** صف واحد أو null */
    async one(sql, ...args) {
      return await D1.prepare(sql).bind(...args).first();
    },

    /** كل الصفوف */
    async all(sql, ...args) {
      const r = await D1.prepare(sql).bind(...args).all();
      return r.results || [];
    },

    /** تنفيذ بيرجّع meta (فيها changes) */
    async run(sql, ...args) {
      return await D1.prepare(sql).bind(...args).run();
    },

    /** قيمة عمود واحد */
    async val(sql, ...args) {
      const row = await D1.prepare(sql).bind(...args).first();
      if (!row) return null;
      return row[Object.keys(row)[0]];
    },

    /** عبارات متعددة في transaction واحدة */
    async batch(stmts) {
      if (!stmts.length) return [];
      return await D1.batch(stmts);
    },

    prep(sql, ...args) {
      return D1.prepare(sql).bind(...args);
    },
  };
}

/**
 * تعديل جزئي من كائن — التوأم لـ `updateObj_`.
 * بيبني `UPDATE ... SET a=?, b=? WHERE id=?` من المفاتيح الموجودة بس.
 * أسماء الأعمدة **مالهاش أي علاقة بدخل المستخدم** — كلها ثوابت في الكود.
 */
export function buildUpdate(table, patch, whereCol, whereVal) {
  const keys = Object.keys(patch);
  if (!keys.length) return null;
  const sets = keys.map((k) => `"${k}" = ?`).join(', ');
  const args = keys.map((k) => patch[k]);
  args.push(whereVal);
  return { sql: `UPDATE ${table} SET ${sets} WHERE ${whereCol} = ?`, args };
}

export async function updateRow(db, table, patch, whereCol, whereVal) {
  const u = buildUpdate(table, patch, whereCol, whereVal);
  if (!u) return;
  await db.run(u.sql, ...u.args);
}

/** إدخال من كائن — التوأم لـ `appendObj_` */
export async function insertRow(db, table, obj) {
  const keys = Object.keys(obj);
  const cols = keys.map((k) => `"${k}"`).join(', ');
  const marks = keys.map(() => '?').join(', ');
  await db.run(`INSERT INTO ${table} (${cols}) VALUES (${marks})`,
    ...keys.map((k) => obj[k]));
  return obj;
}

/** نص أو فراغ — القاعدة بتخزّن NULL، والواجهة مستنية '' */
export const s = (v) => (v === null || v === undefined ? '' : String(v));

/** '' → NULL قبل الكتابة */
export const orNull = (v) =>
  (v === undefined || v === null || v === '' ? null : v);
