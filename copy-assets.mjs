// نسخ ملفات الواجهة إلى مجلد www لتجهيزها لـ Capacitor
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const WWW = path.join(ROOT, 'www');

// إنشاء مجلد www إذا لم يكن موجوداً
if (fs.existsSync(WWW)) {
  fs.rmSync(WWW, { recursive: true, force: true });
}
fs.mkdirSync(WWW, { recursive: true });

const filesToCopy = ['index.html', 'manifest.json', 'sw.js'];
const dirsToCopy = ['css', 'js', 'icons', '.well-known'];

for (const file of filesToCopy) {
  const src = path.join(ROOT, file);
  const dest = path.join(WWW, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
  }
}

for (const dir of dirsToCopy) {
  const src = path.join(ROOT, dir);
  const dest = path.join(WWW, dir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, dest, { recursive: true });
  }
}

console.log('✅ تم تجهيز ونسخ ملفات الواجهة بنجاح إلى مجلد www/');
