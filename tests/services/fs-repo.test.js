'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { writeXmlConfig, readExistingXmlConfig } = require('../../src/services/fs-repo');

/**
 * writeXmlConfig used to be a bare fs.writeFile, so it threw ENOENT whenever
 * C:\Freefilesyncfiles was absent -- which is every fresh install, and any machine
 * where someone has tidied the folder away. project-service catches that and
 * reports "An error occurred while setting up the synchronization", so the project
 * folders got made and the sync pair was silently dropped.
 *
 * Seeding at launch covers the normal case; this makes the write itself survive a
 * folder that disappears mid-session.
 */

function sandbox() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'pdc-repo-'));
}

test('writing a config creates the directory when it is missing', async () => {
    const target = path.join(sandbox(), 'Freefilesyncfiles', 'SyncSettings.ffs_gui');
    assert.equal(fs.existsSync(path.dirname(target)), false, 'precondition: no folder');

    await writeXmlConfig(target, '<FreeFileSync>pair</FreeFileSync>');

    assert.equal(fs.readFileSync(target, 'utf-8'), '<FreeFileSync>pair</FreeFileSync>');
});

test('writing a config into an existing directory still just writes', async () => {
    const target = path.join(sandbox(), 'SyncSettings.ffs_gui');

    await writeXmlConfig(target, '<FreeFileSync>first</FreeFileSync>');
    await writeXmlConfig(target, '<FreeFileSync>second</FreeFileSync>');

    assert.equal(fs.readFileSync(target, 'utf-8'), '<FreeFileSync>second</FreeFileSync>');
});

test('a missing config reads as null, which is what triggers a full new document', async () => {
    const target = path.join(sandbox(), 'nope', 'SyncSettings.ffs_gui');

    assert.equal(await readExistingXmlConfig(target), null);
    assert.equal(fs.existsSync(path.dirname(target)), false, 'reading must not create anything');
});
