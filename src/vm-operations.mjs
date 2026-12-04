import {createHash} from 'node:crypto';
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

export async function automaticResult({question, model, sandbox, actor, ownerKey, attachments = [], host, docker, kali, knowledge, signal, select = selectOperations}) {
  const actions = new Map();
  for (const [name, command] of operations) {
    actions.set('vm.' + name, async () => {
      const result = await sandbox.vmExec({command, timeoutSecs: 20, actor, ownerKey});
      if (!result.ok) throw Error(result.stderr?.trim() || 'VM exit ' + result.exit_code);
      return result.stdout?.trim() || '(no output)';
    });
  }
  if (host) actions.set('host.metrics', host);
  if (docker) actions.set('docker.containers', docker);
  if (kali) actions.set('kali.packages', kali);
  if (knowledge) actions.set('docs.search', () => knowledge(question));
  const files = attachments.filter(file => typeof file?.content === 'string').slice(0, 3);
  if (files.length) {
    const transforms = {
      sha256: value => createHash('sha256').update(value).digest('hex'),
      sortLines: value => value.split(/\r?\n/).sort().join('\n'),
      uniqueLines: value => [...new Set(value.split(/\r?\n/))].join('\n'),
      formatJson: value => JSON.stringify(JSON.parse(value), null, 2),
      countLines: value => value.split(/\r\n|\n|\r/).length - Number(/(?:\r|\n)$/.test(value) || !value)
    };
    for (const [name, transform] of Object.entries(transforms)) {
      actions.set('attachment.' + name, () => files.map(file => file.name + '\n' + transform(file.content)).join('\n\n'));
    }
  }
  const reply = await select({question, model, signal, names: [...actions.keys()], automatic: true});
  let plan;
  try { plan = JSON.parse(reply.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); }
  catch { throw Error('The model returned an unreadable action selection. No action ran.'); }
  if (Array.isArray(plan) && plan.length === 1 && plan[0] === 'answer') return null;
  if (!Array.isArray(plan) || !plan.length || plan.some(name => !actions.has(name))) {
    return 'No matching automatic operation is available. No action ran.';
  }
  const outputs = [];
  for (const name of new Set(plan)) {
    signal.throwIfAborted();
    try {
      const data = await actions.get(name)();
      outputs.push(name + '\n' + (typeof data === 'string' ? data : JSON.stringify(data, null, 2)));
    } catch (err) {
      outputs.push(name + ' failed: ' + err.message);
      break;
    }
  }
  return outputs.join('\n\n');
}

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

async function selectOperations({question, model, names, signal, automatic}) {
  const token = await fs.readFile('/var/lib/cp-lgb/mgmt.token', 'utf8').catch(() => '');
  const base = process.env.CP_LGB_URL || 'http://127.0.0.1:17400';
  const resp = await fetch(base.replace(/\/$/, '') + '/api/v1/playground', {
    method: 'POST', signal,
    headers: {'Content-Type':'application/json', ...(token.trim() && {'X-CP-LGB-Mgmt-Token':token.trim()})},
    body: JSON.stringify({model: model || 'cp-lgb-coder', stream:false, temperature:0, max_tokens:96, messages:[
      {role:'system', content:automatic ? 'Classify the user request. Return only a JSON array. For a question asking for explanation or writing, return ["answer"]. For a request to perform work select every required operation from this list: ' + JSON.stringify(names) + '. Choose the environment requested. For unsupported work or dependencies that these independent operations cannot fulfill, return []. Do not substitute an explanation for execution.' : 'Select operations for the local Ubuntu guest. Reply with only a JSON array of names from ' + JSON.stringify(names) + '. Select all operations needed. Return [] for advice, remote targets, host requests, or unsupported actions. packages lists the first 100 installed packages.'},
      {role:'user', content:question}
    ]})
  });
  if (!resp.ok && automatic) throw Error('Operation selection failed (HTTP ' + resp.status + '). No action ran.');
  if (!resp.ok) return '';
  return (await resp.json()).choices?.[0]?.message?.content || '';
}
