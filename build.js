'use strict';
const fs = require('fs');
const esbuild = require('esbuild');

(async () => {
  fs.rmSync('public', { recursive: true, force: true });
  fs.mkdirSync('public/js', { recursive: true });
  fs.mkdirSync('public/css', { recursive: true });
  const common = { bundle: true, minify: true, sourcemap: false, legalComments: 'none', logLevel: 'warning' };
  await esbuild.build({ ...common, entryPoints: ['client/js/client.js'], target: ['es2020'], outfile: 'public/js/app.js' });
  await esbuild.build({ ...common, entryPoints: ['client/css/style.css'], outfile: 'public/css/app.css' });
  fs.copyFileSync('client/index.html', 'public/index.html');
  fs.cpSync('client/images', 'public/images', { recursive: true });
  console.log('public/ gerado.');
})();
