import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const source=await fs.readFile(new URL('../public/system-tools.js',import.meta.url),'utf8');
const helpers=source.slice(source.indexOf('function terminalSuggestedCommand'),source.indexOf('async function terminalPage'));
const context=vm.createContext({});
vm.runInContext(helpers,context);
test('AI terminal commands require an explicit single-line suggestion',()=>{
  const parse=context.terminalSuggestedCommand;
  assert.equal(parse('Use `df -h` to inspect disks.'),'df -h');
  assert.equal(parse('```bash\ndf -h\n```'),'df -h');
  assert.equal(parse('```sh\nprintf hello\n```'),'printf hello');
  assert.equal(parse('Unable to generate a command.'),null);
  assert.equal(parse('```bash\nwhoami\nid\n```'),null);
  assert.equal(parse(undefined),null);
});
test('font changes apply one identical step to every terminal and respect limits',()=>{
  const applied=[];
  const sessions=[1,2,3].map(()=>({widget:{setFontSize:n=>applied.push(n)}}));
  assert.equal(context.terminalResizeFonts(sessions,14,1),15);
  assert.deepEqual(applied,[15,15,15]);
  assert.equal(context.terminalResizeFonts([],24,1),24);
  assert.equal(context.terminalResizeFonts([],10,-1),10);
});
