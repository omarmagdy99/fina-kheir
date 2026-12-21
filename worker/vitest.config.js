import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

/**
 * الاختبارات بتشتغل جوه workerd الحقيقي مع D1 حقيقية (محلية) —
 * مش محاكاة. يعني CASCADE و UNIQUE و batch كلها بتتجرّب فعلًا.
 */
export default defineWorkersConfig({
  test: {
    poolOptions: {
      workers: {
        singleWorker: true,
        miniflare: {
          compatibilityDate: '2024-11-06',
          /* الاختبارات بس محتاجة ده — عشان `node:crypto` (المرجع المستقل)
             و`node:fs` (قراءة ملف الهيكل). الـ Worker المنشور **مش** محتاجه. */
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: ['DB'],
          bindings: { PEPPER: 'test-pepper-value-do-not-use-in-prod', ALLOWED_ORIGINS: '' },
        },
      },
    },
  },
});
