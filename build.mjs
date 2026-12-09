// Build the single-file offline application: dist/Usual_Intake_Calculator.html
// Usage: npm run build   (needs esbuild: npm install)
import { build } from 'esbuild';
import fs from 'fs';

const out = await build({
  entryPoints: ['src/ui/app.js'],
  bundle: true,
  format: 'iife',
  target: ['es2020'],
  minify: true,
  write: false,
  legalComments: 'none',
});
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = fs.readFileSync('src/ui/styles.css', 'utf8');
const favicon = `data:image/svg+xml,${encodeURIComponent(fs.readFileSync('assets/logo.svg', 'utf8').trim())}`;
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self' blob: data:; worker-src blob:; base-uri 'none'; form-action 'none'">
<title>Usual Intake Calculator</title>
<link rel="icon" type="image/svg+xml" href="${favicon}">
<style>${css}</style>
</head>
<body>
<noscript>This application needs JavaScript. It runs entirely offline in your browser.</noscript>
<div id="app"></div>
<script>${js}</script>
</body>
</html>
`;
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/Usual_Intake_Calculator.html', html);
console.log(`dist/Usual_Intake_Calculator.html  ${(html.length / 1024).toFixed(0)} KB`);
