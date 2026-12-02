const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'Nyaya Sakhi – Prototype.html'), 'utf8');
if (!html.includes('<!DOCTYPE html>')) throw new Error('Prototype HTML is missing its doctype');
if (!html.includes('</html>')) throw new Error('Prototype HTML is incomplete');
if (!fs.existsSync(path.join(root, 'api/chat.js'))) throw new Error('Chat API is missing');
if (!fs.existsSync(path.join(root, 'api/complaints.js'))) throw new Error('Complaints API is missing');
for (const file of ['chat.js','complaint-draft.js','auth.js','complaints.js','evidence.js','evidence-upload.js']) {
  if (!fs.existsSync(path.join(root, 'netlify', 'functions', file))) throw new Error(`Netlify function missing: ${file}`);
}
if (!fs.existsSync(path.join(root, 'netlify.toml'))) throw new Error('netlify.toml is missing');
console.log('Static build check passed');
