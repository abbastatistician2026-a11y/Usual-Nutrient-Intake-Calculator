// Build the short statistical-methods document: docs/Statistical_Methods.html (and .pdf when
// Playwright with Chromium is available).   Usage: node scripts/build-docs.mjs
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { SECTIONS, DOC_CSS, DOC_TITLE } from '../src/docs/methods.js';

const logo = fs.readFileSync('assets/logo.svg', 'utf8').trim();
const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${DOC_TITLE}</title>
<style>
body { font-family: Inter, "Segoe UI", system-ui, Arial, sans-serif; max-width: 860px; margin: 36px auto; padding: 0 24px; }
header { display: flex; align-items: center; gap: 16px; border-bottom: 2px solid #0f766e; padding-bottom: 14px; margin-bottom: 8px; }
header svg { width: 56px; height: 56px; flex: none; }
header h1 { font-size: 22px; margin: 0; color: #0f172a; }
header p { margin: 2px 0 0; color: #475569; font-size: 13px; }
nav { font-size: 13px; color: #475569; margin: 10px 0 4px; line-height: 1.8; }
nav a { color: #0f766e; text-decoration: none; }
section { break-inside: auto; }
${DOC_CSS}
@media print { body { margin: 0; max-width: none; } nav { display: none; } .doc-body h2 { break-after: avoid; } }
</style></head>
<body class="doc-body">
<header>${logo}<div><h1>${DOC_TITLE}</h1><p>A short explanation of each statistical method used in the Usual Intake Calculator, with formulae.</p></div></header>
<nav>${SECTIONS.map((s) => `<a href="#${s.id}">${s.title}</a>`).join(' · ')}</nav>
${SECTIONS.map((s) => `<section id="${s.id}"><h2>${s.title}</h2>${s.html}</section>`).join('\n')}
</body></html>
`;
fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/Statistical_Methods.html', html);
console.log('docs/Statistical_Methods.html');
try {
  const { chromium } = createRequire(import.meta.url)('playwright'); // resolves NODE_PATH / global installs too
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('file://' + path.resolve('docs/Statistical_Methods.html'));
  await page.pdf({ path: 'docs/Statistical_Methods.pdf', format: 'A4', margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' }, printBackground: true });
  await browser.close();
  console.log('docs/Statistical_Methods.pdf');
} catch (e) {
  console.log(`PDF not built (${e.message.split('\n')[0]}). Open the HTML file and print to PDF instead.`);
}
