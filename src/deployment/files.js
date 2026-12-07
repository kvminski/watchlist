import { constants, createReadStream } from 'node:fs';
import { copyFile, link, lstat, mkdir, mkdtemp, open, readFile, realpath, rename, symlink, unlink } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const readJson = async path => JSON.parse(await readFile(path, 'utf8'));

export async function publishJson(path, data) {
    const temporary = path + '.' + randomUUID() + '.tmp';
    const file = await open(temporary, 'wx', 0o600);
    try {
        await file.writeFile(JSON.stringify(data) + '\n');
        await file.sync();
    } finally { await file.close(); }
    await rename(temporary,path);
    const directory = await open(dirname(path));
    try { await directory.sync(); } finally { await directory.close(); }
}

export async function describe(root, path) {
    const physicalRoot = await realpath(root);
    const file = resolve(physicalRoot,path);
    if (!file.startsWith(physicalRoot + '/') || await realpath(file) !== file || !(await lstat(file)).isFile()) {
        throw new Error('Artifact must be a regular file beneath its root');
    }
    const checksum=createHash('sha256');
    let bytes=0;
    for await (const chunk of createReadStream(file)) {
        checksum.update(chunk);
        bytes+=chunk.length;
    }
    return { hash:checksum.digest('hex'),bytes };
}

export async function verifyFile(root, path, expected) {
    const got = await describe(root,path);
    if (got.hash !== expected.hash || got.bytes !== expected.bytes) throw new Error('Artifact checksum or size mismatch: ' + path);
}

async function ensureDirectory(root, path) {
    let current = await realpath(root);
    for (const component of path.split('/').filter(Boolean)) {
        if (component === '.' || component === '..') throw new Error('Invalid directory component');
        current = join(current,component);
        await mkdir(current).catch(error => { if (error.code !== 'EEXIST') throw error; });
        if (!(await lstat(current)).isDirectory()) throw new Error('Directory cannot be a symbolic link');
    }
}

export async function installArtwork(source, target, entries) {
    for (const [path, descriptor] of Object.entries(entries)) {
        try {
            await verifyFile(target,path,descriptor);
            continue;
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
        await verifyFile(source,path,descriptor);
        await ensureDirectory(target,dirname(path));
        const temporary = join(target,path+'.'+randomUUID()+'.part');
        await copyFile(join(source,path),temporary,constants.COPYFILE_EXCL);
        try {
            await verifyFile(target,relative(target,temporary),descriptor);
            // Never replace an entry at a content-addressed destination.
            await link(temporary,join(target,path));
        } finally { await unlink(temporary); }
    }
}

export async function prepareRelease({ root, staging, previousApp, next, payload }) {
    const folder = join(root,'releases',next.id);
    await ensureDirectory(root,'releases');
    const previous = join(root,'releases',previousApp);
    let exists = false;
    try {
        exists = (await lstat(folder)).isDirectory();
        if (!exists) throw new Error('Release path must be a directory');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const work = exists ? folder : await mkdtemp(join(root,'releases','.staging-'));
    for (const [path, descriptor] of Object.entries(next.application)) {
        if (!exists) {
            const source = Object.hasOwn(payload.application,path) ? join(staging,'application') : previous;
            await verifyFile(source,path,descriptor);
            await ensureDirectory(work,dirname(path) === '.' ? '' : dirname(path));
            await copyFile(join(source,path),join(work,path),constants.COPYFILE_EXCL);
        }
        await verifyFile(work,path,descriptor);
    }
    if (!exists) {
        if (next.application['package-lock.json']) {
            const dependencyKey = next.application['package-lock.json'].hash;
            const dependencyStore = join(root,'dependencies',dependencyKey);
            if (!(await lstat(join(dependencyStore,'node_modules'))).isDirectory()) throw new Error('Production dependencies must be staged first');
            await verifyFile(dependencyStore,'package-lock.json',next.application['package-lock.json']);
            await verifyFile(dependencyStore,'package.json',next.application['package.json']);
            await symlink(join(dependencyStore,'node_modules'),join(work,'node_modules'));
        }
        await ensureDirectory(work,'data/tmdb-catalogue-production');
        await symlink(join(root,'artwork'),join(work,'data/tmdb-catalogue-production/artwork'));
        await rename(work,folder);
    }
    return folder;
}

export async function switchRelease(root, id) {
    const folder = join(root,'releases',id);
    if (!(await lstat(folder)).isDirectory() || await realpath(folder) !== folder) throw new Error('Invalid release directory');
    const temporary = join(root,'.current-'+randomUUID());
    await symlink('releases/'+id,temporary);
    await rename(temporary,join(root,'current'));
}

export function runChecked(command, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(command,args,{stdio:'inherit'});
        child.once('error',reject);
        child.once('exit',code => code === 0 ? resolve() : reject(new Error(command + ' failed')));
    });
}
