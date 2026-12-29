const fs = require('fs');
const crypto = require('crypto');
const bugsRoot = '/Users/vikas/dev/research/bugs';
const readme = fs.readFileSync(`${bugsRoot}/README.md`, 'utf8');
const rows = [];
const re = /^\|\s*\[`([^`]+)`\]\(\.opencode\/skills\/([^/]+)\/SKILL\.md\)\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|/gm;
let m;
while ((m = re.exec(readme))) {
  rows.push({
    id: m[1],
    category: null,
    vendor: m[3].trim(),
    interface: m[4].trim(),
    level: m[5].trim(),
    runs: m[6].trim(),
    address: `${bugsRoot}/.opencode/skills/${m[2]}/SKILL.md`,
  });
}
// categories from the "### <name> (<n>)" headers preceding tables
const lines = readme.split('\n');
let category = '';
let idx = 0;
for (const line of lines) {
  const h = line.match(/^###\s+(.+?)\s*\((\d+)\)/);
  if (h) category = h[1];
  const r = line.match(/^\|\s*\[`([^`]+)`\]/);
  if (r && rows[idx]) {
    rows[idx].category = category;
    idx += 1;
  }
}
let missing = 0;
for (const row of rows) {
  if (!fs.existsSync(row.address)) {
    row.state = 'BLOCKED';
    row.digest = null;
    missing += 1;
  } else {
    row.digest = crypto.createHash('sha256').update(fs.readFileSync(row.address)).digest('hex');
    row.state = 'APPLICABLE-NOT-RUN';
  }
}
const out = [
  '# ROSTER',
  '',
  `Source: ${bugsRoot}/README.md`,
  `Parsed: ${new Date().toISOString()} · rows ${rows.length} · missing ${missing}`,
  '',
  '| id | category | vendor | interface | level | runs | digest | state |',
  '|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.id} | ${r.category ?? ''} | ${r.vendor} | ${r.interface} | ${r.level} | ${r.runs} | ${r.digest ? `${r.digest.slice(0, 16)}…` : 'MISSING'} | ${r.state} |`),
  '',
];
fs.writeFileSync('ROSTER.md', out.join('\n'));
fs.writeFileSync('roster.json', JSON.stringify(rows, null, 2));
console.log(`rows=${rows.length} missing=${missing}`);
console.log('categories:', [...new Set(rows.map((r) => r.category))].join(' · '));
