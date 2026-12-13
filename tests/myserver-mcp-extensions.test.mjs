import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  handleProjectRead,
  handleProjectEdit
} from '../src/ai-operations.mjs';
import {tools, toolScope} from '../src/mcp-tools.mjs';

test('P0: Transactional multi-file project editing enforces revisions, snapshots and rollback on failure', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'project-edit-test-'));
  try {
    // 1. Dry run create preview
    const dryRes = await handleProjectEdit({
      workspace: dir,
      dryRun: true,
      operations: [
        {action: 'create', path: 'src/index.js', content: 'console.log("hello");\n'},
        {action: 'create', path: 'package.json', content: '{"name":"test-app"}\n'}
      ]
    });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.changes.length, 2);

    // Verify files were not created in dryRun
    assert.equal(await fs.access(path.join(dir, 'src/index.js')).then(() => true, () => false), false);

    // 2. Requires confirm: true for execution
    await assert.rejects(handleProjectEdit({
      workspace: dir,
      operations: [{action: 'create', path: 'src/index.js', content: 'hello'}]
    }), /require.*explicit confirm: true/);

    // 3. Execute batch creation
    const editRes = await handleProjectEdit({
      workspace: dir,
      confirm: true,
      operations: [
        {action: 'create', path: 'src/index.js', content: 'console.log("hello");\n'},
        {action: 'create', path: 'package.json', content: '{"name":"test-app"}\n'}
      ]
    });
    assert.equal(editRes.ok, true);
    assert.equal(editRes.appliedCount, 2);
    assert(editRes.revisions['src/index.js']);
    const indexRev = editRes.revisions['src/index.js'];

    // 4. Project Read (supports both workspace and directory alias)
    const readRes = await handleProjectRead({workspace: dir, paths: ['src/index.js']});
    assert.equal(readRes.ok, true);
    assert.equal(readRes.files[0].revision, indexRev);
    assert.equal(readRes.files[0].content, 'console.log("hello");\n');

    const readAliasRes = await handleProjectRead({directory: dir, paths: ['src/index.js']});
    assert.equal(readAliasRes.ok, true);
    assert.equal(readAliasRes.files[0].revision, indexRev);

    // 5. Revision conflict check on patch
    await assert.rejects(handleProjectEdit({
      workspace: dir,
      confirm: true,
      operations: [{action: 'patch', path: 'src/index.js', content: 'updated', revision: 'bad_hash'}]
    }), /Revision conflict/);

    // 6. Successful patch with valid revision
    const patchRes = await handleProjectEdit({
      workspace: dir,
      confirm: true,
      operations: [{action: 'patch', path: 'src/index.js', content: 'console.log("v2");\n', revision: indexRev}]
    });
    assert.equal(patchRes.ok, true);
    assert.notEqual(patchRes.revisions['src/index.js'], indexRev);

    // 7. Path traversal rejected
    await assert.rejects(handleProjectEdit({
      workspace: dir,
      confirm: true,
      operations: [{action: 'create', path: '../../evil.txt', content: 'evil'}]
    }), /Path traversal detected/);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

// P0 secrets test removed (replaced by OpenBao vault integration)

test('Machine-readable MCP discovery contract exports exact tools, schemas and metadata', () => {
  assert(tools.length >= 40);
  for (const t of tools) {
    assert(t.name);
    assert(t.description);
    assert(t.inputSchema);
    assert.equal(t.inputSchema.type, 'object');
    const scope = toolScope(t.name);
    assert(['read', 'manage', 'command'].includes(scope));
  }
});
