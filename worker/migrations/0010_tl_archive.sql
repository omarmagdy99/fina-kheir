-- أرشيف المحاضر القديمة — اجتماعات قبل التطبيق
-- =============================================================================
-- محاضر اللجنة من قبل ما التطبيق يشتغل (يوليو 2024 → أغسطس 2026) اتنقلت
-- كمرجع للبحث والرجوع. ليها قاعدتين ملزمتين:
--
--   1. **مالهاش نقط خالص.** `archived = 1` بيشيل الاجتماع من حساب الحضور،
--      وتكليفاته بره حساب التنفيذ — مهما كانت حالتها أو موعدها.
--   2. **الحضور فيه ناس ملهاش حساب.** اللي اسمه طابق فرد موجود اتربط بيه
--      في `tl_attendance` عادي، والباقي في `tl_guest_attendance` بالاسم بس —
--      من غير ما يتعمل لهم حساب في `tl_users`.
--
-- الجدول الجديد عام مش خاص بالأرشيف: أي اجتماع ممكن يبقى فيه ضيف. والضيف
-- **مالوش نقط أصلًا** — مش في `tl_users` فمستحيل يدخل الحساب.
--
-- للتطبيق (شوف التحذير في CLAUDE.md عن `--file`):
--   node node_modules/wrangler/bin/wrangler.js d1 execute meeting-may --remote --command "<محتوى الملف>"
-- =============================================================================

ALTER TABLE tl_meetings ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1));

CREATE TABLE IF NOT EXISTS tl_guest_attendance (
  meeting_id TEXT NOT NULL REFERENCES tl_meetings(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  "order"    INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (meeting_id, name)
);
