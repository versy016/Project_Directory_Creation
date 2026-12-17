'use strict';

const fs = require('fs');
const path = require('path');

const { roots } = require('../config/roots');
const { CONFIG_FILES } = require('./ffs-repair-service');

/**
 * Put the FreeFileSync config folder in place on a machine that has never run
 * this app, without ever touching a config that is already there.
 *
 * The three .ffs_gui files ship next to the exe (build.extraFiles in
 * package.json), but nothing moved them into C:\Freefilesyncfiles, so a fresh
 * install had neither the folder nor the configs. The first project then failed
 * its sync-pair write with ENOENT, which project-service reports as the
 * uninformative "An error occurred while setting up the synchronization" -- after
 * the project folders have already been created and copied up.
 *
 * WHY COPY-IF-MISSING AND NOTHING ELSE: seeding used to live inline in main.js
 * and was commented out in 1a1f6d2 ("fixed bug of freefilesync folder pairs
 * getting deleted") because it copied with { overwrite: true } on every single
 * launch, so each start replaced the user's accumulated folder pairs with the
 * empty shipped skeleton. That is the bug this module must never reintroduce.
 * A config that exists is the user's, whatever is in it -- including an empty
 * file. We only ever fill a gap.
 */

/** Seeded set == scanned set. Derived, so the two cannot drift. */
const CONFIG_NAMES = CONFIG_FILES.map((entry) => entry.name);

/**
 * @param {object} [options]
 * @param {string} [options.configDir]   defaults to the configured FreeFileSync dir
 * @param {string[]} [options.sourceDirs] where the shipped configs are, in order of
 *   preference. Packaged: next to the exe, then inside the app bundle.
 * @param {string[]} [options.files]
 * @param {object} [options.io]          injected for testing
 * @returns {{createdDir: boolean, copied: string[], present: string[],
 *            missing: string[], errors: Array<{file: string, message: string}>,
 *            configDir: string}}
 */
function ensureSyncConfigs({
    configDir = roots.ffsConfigDir,
    sourceDirs = [path.join(__dirname, '..', '..')],
    files = CONFIG_NAMES,
    io = fs,
} = {}) {
    const copied = [];
    const present = [];
    const missing = [];
    const errors = [];
    let createdDir = false;

    try {
        if (!io.existsSync(configDir)) {
            io.mkdirSync(configDir, { recursive: true });
            createdDir = true;
        }
    } catch (error) {
        errors.push({ file: configDir, message: error.message });
        return { createdDir, copied, present, missing, errors, configDir };
    }

    for (const name of files) {
        const target = path.join(configDir, name);

        // The whole contract, in one branch: if it is there, it stays as it is.
        if (io.existsSync(target)) {
            present.push(name);
            continue;
        }

        const source = sourceDirs
            .map((dir) => path.join(dir, name))
            .find((candidate) => io.existsSync(candidate));

        if (!source) {
            // Nothing to copy from. Not fatal: the first project creation builds a
            // complete config from scratch via ffs-config.createFullXmlConfig.
            missing.push(name);
            continue;
        }

        try {
            io.copyFileSync(source, target);
            copied.push(name);
        } catch (error) {
            // One unwritable file must not stop the others being put in place.
            errors.push({ file: name, message: error.message });
        }
    }

    return { createdDir, copied, present, missing, errors, configDir };
}

/**
 * What to tell the user. Empty string when nothing happened, which is the normal
 * case on every launch after the first -- silence is the point.
 */
function describeSeeding(report) {
    if (!report || (report.copied.length === 0 && report.errors.length === 0)) {
        return '';
    }

    const lines = [];

    if (report.copied.length > 0) {
        lines.push(
            report.createdDir
                ? `Set up the FreeFileSync folder at ${report.configDir}.`
                : `Restored missing FreeFileSync settings in ${report.configDir}.`
        );
        lines.push('');
        for (const name of report.copied) {
            lines.push(`  • ${name}`);
        }
        if (report.present.length > 0) {
            lines.push('', 'Settings already on this machine were left as they are.');
        }
    }

    if (report.errors.length > 0) {
        lines.push('', 'Could not be put in place:');
        for (const error of report.errors) {
            lines.push(`  • ${error.file}: ${error.message}`);
        }
        lines.push('', 'Syncing new projects will fail until this is sorted out.');
    }

    return lines.join('\n').trim();
}

module.exports = {
    ensureSyncConfigs,
    describeSeeding,
    CONFIG_NAMES,
};
