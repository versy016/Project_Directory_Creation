'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const {
    ensureSyncConfigs,
    describeSeeding,
    CONFIG_NAMES,
} = require('../../src/services/ffs-seed');
const { CONFIG_FILES } = require('../../src/services/ffs-repair-service');

/**
 * Seeding C:\Freefilesyncfiles on a machine that has never run the app.
 *
 * The shipped .ffs_gui files sit next to the exe (build.extraFiles). Nothing ever
 * moved them into place, so a fresh install had no folder and no configs, and the
 * first project creation died with ENOENT behind "An error occurred while setting
 * up the synchronization."
 *
 * The hard constraint is the one that got the old seeding code commented out in
 * 1a1f6d2: it force-copied with { overwrite: true } on EVERY launch, wiping every
 * folder pair the user had accumulated. So: create what is missing, never touch
 * what is there.
 */

function sandbox() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'pdc-seed-'));
}

/** A source directory holding the three shipped configs, with recognisable bodies. */
function shippedSource() {
    const dir = sandbox();
    for (const name of CONFIG_NAMES) {
        fs.writeFileSync(path.join(dir, name), `<shipped>${name}</shipped>`, 'utf-8');
    }
    return dir;
}

test('a fresh machine gets the folder and every shipped config', () => {
    const source = shippedSource();
    const configDir = path.join(sandbox(), 'Freefilesyncfiles');

    assert.equal(fs.existsSync(configDir), false, 'precondition: nothing there yet');

    const report = ensureSyncConfigs({ configDir, sourceDirs: [source] });

    assert.equal(report.createdDir, true);
    assert.deepEqual(report.copied.sort(), [...CONFIG_NAMES].sort());
    assert.deepEqual(report.errors, []);

    for (const name of CONFIG_NAMES) {
        assert.equal(
            fs.readFileSync(path.join(configDir, name), 'utf-8'),
            `<shipped>${name}</shipped>`,
            `${name} should have been placed`
        );
    }
});

test('an existing config is never replaced, even when it differs from the shipped one', () => {
    const source = shippedSource();
    const configDir = sandbox();

    // What a real user's file looks like: the shipped skeleton plus years of pairs.
    const precious = '<FreeFileSync>every folder pair the user has ever made</FreeFileSync>';
    const target = path.join(configDir, 'SyncSettings.ffs_gui');
    fs.writeFileSync(target, precious, 'utf-8');

    const report = ensureSyncConfigs({ configDir, sourceDirs: [source] });

    assert.equal(
        fs.readFileSync(target, 'utf-8'),
        precious,
        'THE regression: seeding must not overwrite a config that already exists'
    );
    assert.ok(report.present.includes('SyncSettings.ffs_gui'));
    assert.ok(!report.copied.includes('SyncSettings.ffs_gui'));

    // The other two were genuinely absent, so those are still placed.
    assert.deepEqual(
        report.copied.sort(),
        ['SyncSettingsJdrive.ffs_gui', 'SyncSettings_Quotes.ffs_gui']
    );
});

test('running twice copies nothing the second time', () => {
    const source = shippedSource();
    const configDir = sandbox();

    ensureSyncConfigs({ configDir, sourceDirs: [source] });
    const stamps = CONFIG_NAMES.map((name) => fs.statSync(path.join(configDir, name)).mtimeMs);

    const second = ensureSyncConfigs({ configDir, sourceDirs: [source] });

    assert.deepEqual(second.copied, [], 'nothing left to do');
    assert.deepEqual(second.present.sort(), [...CONFIG_NAMES].sort());
    assert.deepEqual(
        CONFIG_NAMES.map((name) => fs.statSync(path.join(configDir, name)).mtimeMs),
        stamps,
        'the files must not even be rewritten with identical bytes'
    );
});

test('an empty existing config still counts as present -- a zero-byte file is the user\'s', () => {
    const source = shippedSource();
    const configDir = sandbox();
    const target = path.join(configDir, 'SyncSettings.ffs_gui');
    fs.writeFileSync(target, '', 'utf-8');

    const report = ensureSyncConfigs({ configDir, sourceDirs: [source] });

    assert.equal(fs.readFileSync(target, 'utf-8'), '');
    assert.ok(report.present.includes('SyncSettings.ffs_gui'));
});

test('a later source directory is used when the first does not hold the file', () => {
    const first = sandbox();
    const second = shippedSource();
    const configDir = sandbox();

    const report = ensureSyncConfigs({ configDir, sourceDirs: [first, second] });

    assert.deepEqual(report.copied.sort(), [...CONFIG_NAMES].sort());
    assert.deepEqual(report.missing, []);
});

test('a config missing from every source is reported, not thrown', () => {
    const source = shippedSource();
    fs.rmSync(path.join(source, 'SyncSettingsJdrive.ffs_gui'));
    const configDir = sandbox();

    const report = ensureSyncConfigs({ configDir, sourceDirs: [source] });

    assert.deepEqual(report.missing, ['SyncSettingsJdrive.ffs_gui']);
    assert.deepEqual(report.errors, [], 'absent source is not an error, just nothing to copy');
    // The other two must still be placed -- one gap cannot block the rest.
    assert.deepEqual(
        report.copied.sort(),
        ['SyncSettings.ffs_gui', 'SyncSettings_Quotes.ffs_gui']
    );
});

test('a copy failure is captured per file and does not abort the others', () => {
    const source = shippedSource();
    const configDir = sandbox();

    const io = {
        existsSync: fs.existsSync,
        mkdirSync: fs.mkdirSync,
        copyFileSync: (from, to) => {
            if (to.endsWith('SyncSettings.ffs_gui')) {
                throw new Error('EPERM: denied by policy');
            }
            return fs.copyFileSync(from, to);
        },
    };

    const report = ensureSyncConfigs({ configDir, sourceDirs: [source], io });

    assert.equal(report.errors.length, 1);
    assert.equal(report.errors[0].file, 'SyncSettings.ffs_gui');
    assert.match(report.errors[0].message, /EPERM/);
    assert.ok(report.copied.includes('SyncSettings_Quotes.ffs_gui'));
});

test('the seeded set is exactly the set the repair scan maintains', () => {
    assert.deepEqual(
        [...CONFIG_NAMES].sort(),
        CONFIG_FILES.map((entry) => entry.name).sort(),
        'seeding and repairing must never drift apart'
    );
});

test('nothing to report when every config was already in place', () => {
    const source = shippedSource();
    const configDir = sandbox();
    ensureSyncConfigs({ configDir, sourceDirs: [source] });

    const report = ensureSyncConfigs({ configDir, sourceDirs: [source] });

    assert.equal(describeSeeding(report), '', 'a silent no-op must stay silent');
});

test('the user is told which configs were restored', () => {
    const source = shippedSource();
    const configDir = path.join(sandbox(), 'Freefilesyncfiles');

    const message = describeSeeding(ensureSyncConfigs({ configDir, sourceDirs: [source] }));

    assert.match(message, /SyncSettings\.ffs_gui/);
    assert.match(message, /Freefilesyncfiles/);
    // It must not imply anything was overwritten.
    assert.doesNotMatch(message, /replac|overwr/i);
});

test('a copy failure is surfaced even when some files succeeded', () => {
    const report = {
        createdDir: false,
        copied: ['SyncSettings_Quotes.ffs_gui'],
        present: [],
        missing: [],
        errors: [{ file: 'SyncSettings.ffs_gui', message: 'EPERM: denied by policy' }],
        configDir: 'C:\\Freefilesyncfiles',
    };

    const message = describeSeeding(report);

    assert.match(message, /EPERM/);
    assert.match(message, /SyncSettings\.ffs_gui/);
});
