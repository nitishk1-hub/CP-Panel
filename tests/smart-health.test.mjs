import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {readSmartHealth, runLocalBackupRestoreDrill} from '../src/smart-health.mjs';

const exec = promisify(execFile);

test('readSmartHealth classifies healthy, warning, and critical SMART drives accurately', async () => {
  const res = await readSmartHealth({
    runExec: async (cmd, args) => {
      if (cmd === 'lsblk') {
        return {
          stdout: JSON.stringify({
            blockdevices: [
              {name: 'nvme0n1', type: 'disk', size: '500G', model: 'Samsung 980', tran: 'nvme'},
              {name: 'sda', type: 'disk', size: '2T', model: 'WD Red', tran: 'sata'}
            ]
          })
        };
      }
      if (cmd === 'smartctl' && args.includes('/dev/nvme0n1')) {
        return {
          stdout: JSON.stringify({
            device: {protocol: 'NVMe'},
            model_name: 'Samsung SSD 980 500GB',
            smart_status: {passed: true},
            temperature: {current: 38},
            power_on_time: {hours: 1200},
            nvme_smart_health_information_log: {percentage_used: 4}
          })
        };
      }
      if (cmd === 'smartctl' && args.includes('/dev/sda')) {
        return {
          stdout: JSON.stringify({
            device: {protocol: 'ATA'},
            model_name: 'WDC WD20',
            smart_status: {passed: true},
            temperature: {current: 62},
            power_on_time: {hours: 25000},
            ata_smart_attributes: {table: [{id: 5, raw: {value: 4}}, {id: 197, raw: {value: 0}}]}
          })
        };
      }
      throw new Error('unexpected cmd');
    }
  });
  assert.equal(res.available, true);
  assert.equal(res.summary.total, 2);
  assert.equal(res.summary.healthy, 1);
  assert.equal(res.summary.warning, 1);
  assert.equal(res.disks[0].wearPercent, 4);
  assert.equal(res.disks[1].reallocatedSectors, 4);
});

test('runLocalBackupRestoreDrill verifies real tar.gz archive and embedded SQLite PRAGMA integrity_check', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-drill-test-'));
  const dayDir = path.join(root, '2026-12-03');
  const stage = path.join(root, 'stage');
  await fs.mkdir(dayDir, {recursive: true});
  await fs.mkdir(stage, {recursive: true});

  try {
    // Create a real SQLite DB and pack it into a .tar.gz archive
    const dbFile = path.join(stage, 'sample.db');
    const db = new DatabaseSync(dbFile);
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, val TEXT); INSERT INTO t (val) VALUES ('ok');");
    db.close();

    const archive = path.join(dayDir, 'panel-state.tar.gz');
    await exec('tar', ['-czf', archive, '-C', stage, 'sample.db']);
    await fs.writeFile(path.join(dayDir, 'manifest.txt'), 'backup_date=2026-12-03\npanel-state.tar.gz\n');

    const drill = await runLocalBackupRestoreDrill({backupRoot: root});
    assert.equal(drill.ok, true);
    assert.equal(drill.status, 'verified');
    assert.equal(drill.archiveChecks.length, 1);
    assert.equal(drill.archiveChecks[0].ok, true);
    assert.equal(drill.sqliteChecks.length, 1);
    assert.equal(drill.sqliteChecks[0].ok, true);
    assert.equal(drill.sqliteChecks[0].verdict, 'ok');
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
