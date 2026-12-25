import ts from 'typescript';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

let failures = 0;
function fail(message) { console.error(message); failures++; }
if (existsSync('docs/handoffs'))
  fail('一次性交接/验收报告走 Orca 消息或 Item，不得落盘污染仓库');
if (statSync('AGENTS.md').size > 1500)
  fail('把规则左移成类型/Lint/测试，勿往 AGENTS.md 堆 prose');
for (const file of readdirSync('src/physics').filter(f => f.endsWith('.ts'))) {
  const filename = path.join('src/physics', file);
  const source = ts.createSourceFile(filename, readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isImportDeclaration(node) && /(?:^|\/)(ui|render|audio)(?:\/|$)/.test(node.moduleSpecifier.text))
      fail(`${filename}: physics must not import UI, render or audio; pass data through a pure interface instead`);
    if (ts.isIdentifier(node) && ['window', 'document', 'Canvas', 'AudioContext'].includes(node.text))
      fail(`${filename}: browser API ${node.text} belongs in UI/render/audio; pass plain data instead`);
    if (ts.isPropertyAccessExpression(node) && node.expression.getText(source) === 'Math' && node.name.text === 'random')
      fail(`${filename}: Math.random is forbidden in physics; inject the seeded RNG instead`);
    ts.forEachChild(node, visit);
  }
  visit(source);
}
const catalog = JSON.parse(readFileSync('src/catalog/parts.json', 'utf8'));
const groups = { bottles:'bottle', noses:'nose', fins:'fins', nozzles:'nozzle', avionics:'avionics' };
const ids = new Map();
for (const [group, slot] of Object.entries(groups)) {
  if (!Array.isArray(catalog[group]) || !catalog[group].length) { fail(`parts.json: ${group} must be a nonempty array of ${slot} parts`); continue; }
  for (const part of catalog[group]) {
    if (typeof part.id !== 'string' || !part.id.trim()) fail(`parts.json: ${group} part needs a nonempty unique id`);
    else if (ids.has(part.id)) fail(`parts.json: duplicate id ${part.id}; assign a unique id`);
    else ids.set(part.id, slot);
    if (part.slot !== slot) fail(`parts.json: ${part.id} slot must be ${slot}`);
  }
}
for (const slot of Object.values(groups)) if (ids.get(catalog.defaultLoadout?.[slot]) !== slot)
  fail(`parts.json: defaultLoadout.${slot} must reference an existing ${slot} id`);
if (failures) process.exit(1);
console.log('Architecture and catalog checks passed.');
