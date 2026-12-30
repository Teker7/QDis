'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

const RUNTIME_FILES = [
  'manifest.json',
  'i18n.js',
  'content.js',
  'bridge.js',
  'popup.html',
  'popup.css',
  'popup.js',
  'ytdl-core.js',
  'poop.mp3',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'README.md'
];

// Minimal reader of the ZIP central directory: enough to verify entry names
// without depending on unzip/PowerShell output and without an npm package.
function readZipEntryNames(zipPath) {
  const buffer = fs.readFileSync(zipPath);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('ZIP end-of-central-directory record not found');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const names = [];
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Invalid ZIP central directory entry at ' + offset);
    }
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    names.push(name);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

function copyProject(destination) {
  for (const file of RUNTIME_FILES) {
    fs.cpSync(path.join(ROOT, file), path.join(destination, file));
  }
  for (const directory of ['icons', 'fonts', '_locales']) {
    fs.cpSync(path.join(ROOT, directory), path.join(destination, directory), { recursive: true });
  }
  fs.mkdirSync(path.join(destination, 'tools'), { recursive: true });
  fs.cpSync(
    path.join(ROOT, 'tools', 'build.ps1'),
    path.join(destination, 'tools', 'build.ps1')
  );
  fs.cpSync(
    path.join(ROOT, 'tools', 'validate.cjs'),
    path.join(destination, 'tools', 'validate.cjs')
  );
  const internalNotes = path.join(ROOT, 'DO_NOT_OPEN_01.md');
  if (fs.existsSync(internalNotes)) {
    fs.cpSync(internalNotes, path.join(destination, 'DO_NOT_OPEN_01.md'));
  }
}

function powershellCommand() {
  if (process.platform === 'win32') return 'powershell';
  const probe = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], {
    stdio: 'ignore'
  });
  return probe.status === 0 ? 'pwsh' : null;
}

test(
  'build.ps1 creates a clean copy and a portable ZIP with no stale files',
  { timeout: 120000 },
  (t) => {
    const shell = powershellCommand();
    if (!shell) {
      t.skip('PowerShell is not available');
      return;
    }
    const destination = fs.mkdtempSync(path.join(os.tmpdir(), 'qdis-build-'));
    try {
      copyProject(destination);
      const result = spawnSync(
        shell,
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join('tools', 'build.ps1')],
        { cwd: destination, stdio: 'inherit' }
      );
      assert.equal(result.status, 0, 'build.ps1 failed');

      const manifest = JSON.parse(fs.readFileSync(path.join(destination, 'manifest.json'), 'utf8'));
      const zipPath = path.join(destination, 'QDis-' + manifest.version + '.zip');
      assert.ok(fs.existsSync(zipPath), 'release ZIP was not created');

      const names = readZipEntryNames(zipPath);
      assert.ok(names.length > 20);
      assert.deepEqual(
        names.filter((name) => name.includes('\\')),
        [],
        'ZIP entry names must use forward slashes'
      );
      assert.equal(
        names.some((name) => name.startsWith('youtube-dislike-menu/')),
        false,
        'ZIP must not add an extra top-level folder'
      );
      assert.equal(names.some((name) => /mocha|tests\/|tools\/|docs\//.test(name)), false);
      assert.equal(
        names.some((name) => /DO_NOT_OPEN_01\.md$|\.zip$/i.test(name)),
        false,
        'ZIP must not contain archives or internal notes'
      );
      assert.ok(names.includes('manifest.json'));
      assert.ok(names.includes('poop.mp3'));
      assert.ok(names.includes('LICENSE'));
      assert.ok(names.includes('THIRD_PARTY_NOTICES.md'));
      assert.ok(names.includes('fonts/OFL-Manrope.txt'));
      assert.ok(names.includes('fonts/OFL-Unbounded.txt'));
      assert.ok(names.includes('fonts/unbounded-variable.ttf'));
      assert.equal(names.some((name) => /stapel|unbounded-(cyrillic|latin)/.test(name)), false);
      assert.ok(names.includes('_locales/en/messages.json'));

      const loaded = path.join(destination, 'youtube-dislike-menu-1.0.0', 'youtube-dislike-menu');
      assert.ok(fs.existsSync(path.join(loaded, 'manifest.json')));
      assert.equal(fs.existsSync(path.join(loaded, 'mocha.mp3')), false);
      assert.deepEqual(
        fs.readdirSync(path.join(loaded, 'icons')).sort(),
        fs.readdirSync(path.join(destination, 'icons')).sort()
      );
    } finally {
      fs.rmSync(destination, { recursive: true, force: true });
    }
  }
);
