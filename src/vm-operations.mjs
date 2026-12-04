import fs from 'node:fs/promises';

const operations = new Map(Object.entries({
  disk: 'df -h -x tmpfs -x devtmpfs',
  memory: 'free -h',
  load: 'uptime',
  cpu: 'lscpu',
  os: 'cat /etc/os-release',
  kernel: 'uname -r',
  clock: 'date -Is',
  failedServices: 'systemctl --failed --no-pager',
  packages: "dpkg-query -W | head -100"
}));

export async function runVmOperations({question, model, sandbox, actor, ownerKey, signal, select = selectOperations}) {
  const reply = await select({question, model, signal, names: [...operations.keys()]});
  let names;
  try { names = JSON.parse(reply.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return null; }
  if (!Array.isArray(names) || !names.length || names.length > operations.size || names.some(name => !operations.has(name))) return null;
  const outputs = [];
  for (const name of new Set(names)) {
    signal?.throwIfAborted();
    const result = await sandbox.vmExec({command: operations.get(name), timeoutSecs: 20, actor, ownerKey});
    const output = result.ok ? result.stdout?.trim() || '(no output)' : result.stderr?.trim() || 'exit ' + result.exit_code;
    outputs.push(name + '\n' + output);
  }
  return outputs.join('\n\n');
}

async function selectOperations({question, model, names, signal}) {
  const token = await fs.readFile('/var/lib/cp-lgb/mgmt.token', 'utf8').catch(() => '');
  const base = process.env.CP_LGB_URL || 'http://127.0.0.1:17400';
  const resp = await fetch(base.replace(/\/$/, '') + '/api/v1/playground', {
    method: 'POST', signal,
    headers: {'Content-Type':'application/json', ...(token.trim() && {'X-CP-LGB-Mgmt-Token':token.trim()})},
    body: JSON.stringify({model: model || 'cp-lgb-coder', stream:false, temperature:0, max_tokens:96, messages:[
      {role:'system', content:'Select operations for the local Ubuntu guest. Reply with only a JSON array of names from ' + JSON.stringify(names) + '. Select all operations needed. Return [] for advice, remote targets, host requests, or unsupported actions. packages lists the first 100 installed packages.'},
      {role:'user', content:question}
    ]})
  });
  if (!resp.ok) return '';
  return (await resp.json()).choices?.[0]?.message?.content || '';
}
