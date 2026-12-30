'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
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
  'README.md',
  'README.package.md'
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

// Reads one entry's content from the ZIP central directory (stored or deflated).
function readZipEntry(zipPath, wantedName) {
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
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Invalid ZIP central directory entry at ' + offset);
    }
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (name === wantedName) {
      const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
      const data = buffer.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return data.toString('utf8');
      if (method === 8) return zlib.inflateRawSync(data).toString('utf8');
      throw new Error('Unsupported ZIP compression method ' + method + ' for ' + name);
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error('ZIP entry not found: ' + wantedName);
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
      assert.ok(names.includes('README.md'));
      assert.equal(
        names.includes('README.package.md'),
        false,
        'ZIP must contain the packaged README as README.md, not the source name'
      );
      const zipReadme = readZipEntry(zipPath, 'README.md');
      assert.equal(
        zipReadme,
        fs.readFileSync(path.join(destination, 'README.package.md'), 'utf8'),
        'ZIP README.md must be README.package.md, not the GitHub README.md'
      );
      assert.notEqual(
        zipReadme,
        fs.readFileSync(path.join(destination, 'README.md'), 'utf8'),
        'ZIP must not contain the GitHub README with screenshots'
      );
      assert.equal(zipReadme.includes('docs/images/'), false, 'ZIP README must not reference docs/images/');
      assert.equal(/!\[[^\]]*\]\(/.test(zipReadme), false, 'ZIP README must not embed images');
      assert.ok(names.includes('fonts/OFL-Manrope.txt'));
      assert.ok(names.includes('fonts/OFL-Unbounded.txt'));
      assert.ok(names.includes('fonts/unbounded-variable.ttf'));
      assert.equal(names.some((name) => /stapel|unbounded-(cyrillic|latin)/.test(name)), false);
      assert.ok(names.includes('_locales/en/messages.json'));

      const loaded = path.join(destination, 'youtube-dislike-menu-1.0.0', 'youtube-dislike-menu');
      assert.ok(fs.existsSync(path.join(loaded, 'manifest.json')));
      assert.equal(
        fs.readFileSync(path.join(loaded, 'README.md'), 'utf8'),
        fs.readFileSync(path.join(destination, 'README.package.md'), 'utf8'),
        'loaded folder README.md must be the compact packaged README'
      );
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
