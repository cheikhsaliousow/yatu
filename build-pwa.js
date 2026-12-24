/* Build de production PWA YATU → dossier dist/ prêt à héberger (GitHub Pages, Netlify Drop, etc.) */
const fs = require('fs');
const path = require('path');

const root = __dirname;
const dist = path.join(root, 'dist');

const FILES = [
  'index.html',
  'styles.css',
  'app.js',
  'manifest.json',
  'sw.js',
  'icon.png',
  'assets/click.mp3',
  'assets/notif.mp3',
  'assets/yatu-logo.png',
  'icons/apple-touch-icon.png',
  'icons/favicon-32.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png'
];

function rmrf(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}

rmrf(dist);
fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
fs.mkdirSync(path.join(dist, 'icons'), { recursive: true });

for (const rel of FILES) {
  const src = path.join(root, rel);
  if (!fs.existsSync(src)) throw new Error('Fichier manquant : ' + rel);
  fs.copyFileSync(src, path.join(dist, rel));
}
fs.writeFileSync(path.join(dist, '.nojekyll'), '');

// Vérifie que tous les fichiers précachés par le Service Worker existent dans dist/
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const shellMatch = sw.match(/APP_SHELL\s*=\s*\[([\s\S]*?)\]/);
if (!shellMatch) throw new Error('APP_SHELL introuvable dans sw.js');
const shellFiles = [...shellMatch[1].matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]);
const missing = shellFiles.filter((rel) => !fs.existsSync(path.join(dist, rel)));
if (missing.length) throw new Error('Fichiers APP_SHELL absents de dist/ : ' + missing.join(', '));

// Vérifie les icônes du manifest
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
for (const icon of manifest.icons || []) {
  if (!fs.existsSync(path.join(dist, icon.src))) throw new Error('Icône du manifest absente : ' + icon.src);
}

// Vérifie les ressources locales référencées dans index.html
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:href|src)="([^"#]+)"/g)].map((m) => m[1]).filter((u) => !/^(https?:|mailto:|tel:|data:)/.test(u));
const missingRefs = refs.filter((u) => !fs.existsSync(path.join(dist, u.replace(/^\.\//, ''))));
if (missingRefs.length) throw new Error('Références absentes de dist/ : ' + missingRefs.join(', '));

// Taille totale
function dirSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    total += entry.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return total;
}

const out = [];
for (const entry of fs.readdirSync(dist, { withFileTypes: true })) {
  out.push(entry.name + (entry.isDirectory() ? '/' : ''));
}
console.log('DIST OK → ' + dist);
console.log('Fichiers : ' + out.sort().join(', '));
console.log('Taille totale : ' + (dirSize(dist) / 1024).toFixed(1) + ' Ko');
console.log('Service worker : ' + shellFiles.length + ' fichiers précachés');
