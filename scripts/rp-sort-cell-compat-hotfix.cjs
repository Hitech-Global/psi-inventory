'use strict';

const fs = require('fs');
const path = require('path');

const appPath = path.join(__dirname, '..', 'app.js');
const source = fs.readFileSync(appPath, 'utf8');
const oldLine = "var explicitSort=td.getAttribute('data-sort-value');";
const safeLine = "var explicitSort=td && typeof td.getAttribute==='function' ? td.getAttribute('data-sort-value') : null;";

if (source.includes(safeLine)) {
  console.log('[RP-SORT-COMPAT] DOM-safe sort value lookup already applied');
  process.exit(0);
}

const matches = source.split(oldLine).length - 1;
if (matches !== 1) {
  throw new Error('[RP-SORT-COMPAT] Expected exactly one legacy sort lookup; found ' + matches);
}

fs.writeFileSync(appPath, source.replace(oldLine, safeLine), 'utf8');
console.log('[RP-SORT-COMPAT] Applied DOM-safe sort value lookup');
