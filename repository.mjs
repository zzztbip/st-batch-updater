import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { devNull } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

async function statIfPresent(file) {
    try {
        return await fs.lstat(file);
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

async function readManifest(folder) {
    const file = path.join(folder, 'manifest.json');
    const stat = await statIfPresent(file);
    if (!stat?.isFile() || stat.size > 1024 * 1024) return null;
    try {
        return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (error) {
        if (error instanceof SyntaxError || error.code === 'ENOENT') return null;
        throw error;
    }
}

export async function listExtensions(base, scope, writable) {
    let root;
    try {
        root = await fs.realpath(base);
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }
    const entries = await fs.readdir(root, { withFileTypes: true });
    const items = [];
    for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const folder = path.join(root, entry.name);
        try {
            const manifest = await readManifest(folder);
            if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) continue;
            const gitDir = await statIfPresent(path.join(folder, '.git'));
            const displayName = typeof manifest.display_name === 'string' ? manifest.display_name.trim() : '';
            let reason = '';
            if (!writable) reason = '관리자 전용';
            else if (!gitDir) reason = '수동 설치';
            else if (!gitDir.isDirectory()) reason = '연결된 Git 폴더';
            items.push({
                id: scope + '/' + entry.name,
                dirName: entry.name,
                name: displayName || entry.name,
                version: String(manifest.version ?? ''),
                scope,
                writable,
                reason,
                folder,
                root,
            });
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }
    return items;
}

function git(folder, args, signal) {
    return exec('git', [
        '-c', 'core.hooksPath=' + devNull,
        '-c', 'core.fsmonitor=false',
        '-c', 'core.quotepath=false',
        '-c', 'submodule.recurse=false',
        ...args,
    ], {
        cwd: folder,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 90_000,
        maxBuffer: 2 * 1024 * 1024,
        signal,
        env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0',
            GCM_INTERACTIVE: 'Never',
            GIT_ALLOW_PROTOCOL: 'https:http:ssh:git',
        },
    }).then(result => result.stdout);
}

class Hold extends Error {}

function isAborted(error, signal) {
    return Boolean(signal?.aborted || error?.name === 'AbortError' || error?.code === 'ABORT_ERR');
}

function summarizeStderr(error) {
    const raw = typeof error?.stderr === 'string' ? error.stderr : '';
    const line = raw
        .split(/\r?\n/)
        .map(part => part.trim())
        .find(part => part && !part.startsWith('hint:'));
    if (!line) return '';
    const clean = line.replace(/(https?:\/\/)[^/\s@]+@/gi, '$1***@');
    return clean.length > 160 ? clean.slice(0, 157) + '…' : clean;
}

export function toWebUrl(raw) {
    if (typeof raw !== 'string') return '';
    let value = raw.trim();
    if (!value) return '';

    // Convert scp-like SSH URL: git@github.com:user/repo.git -> https://github.com/user/repo
    const scp = value.match(/^[^@\s:]+@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,}):([^\s]+)$/);
    if (scp && !/^[a-zA-Z]+:\/\//.test(value)) {
        value = `https://${scp[1]}/${scp[2].replace(/^\/+/, '')}`;
    } else if (/^(ssh|git):\/\//i.test(value)) {
        value = value.replace(/^(ssh|git):\/\//i, 'https://');
    }

    try {
        const parsed = new URL(value);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
        parsed.username = '';
        parsed.password = '';
        parsed.pathname = parsed.pathname.replace(/\.git\/?$/i, '');
        return parsed.toString();
    } catch {
        return '';
    }
}

async function readDirtyFiles(folder, signal) {
    try {
        const short = await git(folder, ['status', '--short', '--untracked-files=normal', '--ignore-submodules=none'], signal);
        const files = short
            .split(/\r?\n/)
            .filter(line => line.length > 3)
            .map(line => line.slice(3).trim())
            .filter(Boolean);
        if (!files.length) return '';
        const shown = files.slice(0, 4).join(', ');
        return files.length > 4 ? `${shown} 외 ${files.length - 4}개` : shown;
    } catch {
        return '';
    }
}

async function readCheckout(folder, signal) {
    const data = await git(folder, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal', '--ignore-submodules=none'], signal);
    const fields = data.split('\0').filter(Boolean);
    if (fields.some(field => !field.startsWith('# '))) {
        const dirty = await readDirtyFiles(folder, signal);
        throw new Hold(dirty
            ? `로컬에서 수정/추가된 파일이 있어 보류했어요: ${dirty}`
            : '로컬에서 수정되거나 추가된 파일이 있어 보류했어요.');
    }
    const get = key => fields.find(field => field.startsWith(key))?.slice(key.length);
    const head = get('# branch.oid ');
    const branch = get('# branch.head ');
    const upstream = get('# branch.upstream ');
    if (!head || head === '(initial)' || !branch || branch === '(detached)' || !upstream) {
        throw new Hold('체크아웃된 브랜치나 원격 추적 설정이 없어 보류했어요.');
    }
    return { head, branch, upstream };
}

async function assertIdleRepository(folder, signal) {
    const gitDir = path.join(folder, '.git');
    const manifest = await statIfPresent(path.join(folder, 'manifest.json'));
    if (await fs.realpath(folder) !== folder || !(await fs.lstat(gitDir)).isDirectory() || !manifest?.isFile()) {
        throw new Hold('설치 경로가 바뀌었어요. 창을 다시 열어 주세요.');
    }
    const files = await fs.readdir(gitDir);
    const inProgress = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer', 'BISECT_START', 'index.lock', 'commondir'];
    if (inProgress.some(name => files.includes(name))) {
        throw new Hold('진행 중인 다른 Git 작업이 있어 보류했어요.');
    }
    const top = (await git(folder, ['rev-parse', '--show-toplevel'], signal)).trimEnd();
    if (await fs.realpath(top) !== folder) {
        throw new Hold('독립된 확장 Git 저장소가 아니라서 보류했어요.');
    }
}

async function readIncomingCommits(folder, fromHead, toTarget, signal) {
    const countRaw = await git(folder, ['rev-list', '--count', `${fromHead}..${toTarget}`], signal);
    const behind = Number.parseInt(countRaw.trim(), 10) || 0;
    const logRaw = await git(folder, ['log', '--format=%h %s', '-n', '5', `${fromHead}..${toTarget}`], signal);
    const commits = logRaw
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean);
    return { behind, commits };
}

async function inspectAndFetch(folder, signal) {
    await assertIdleRepository(folder, signal);
    const before = await readCheckout(folder, signal);
    const tracking = await git(folder, ['for-each-ref', '--format=%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream)', '--', 'refs/heads/' + before.branch], signal);
    const [remote, ref, trackingRef] = tracking.trimEnd().split('\0');
    if (!remote || remote === '.' || !ref?.startsWith('refs/heads/') || !trackingRef?.startsWith('refs/remotes/')) {
        throw new Hold('원격 추적 브랜치를 확인할 수 없어 보류했어요.');
    }

    await git(folder, ['fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--refmap=', '--', remote, '+' + ref + ':' + trackingRef], signal);
    const target = (await git(folder, ['rev-parse', '--verify', trackingRef + '^{commit}'], signal)).trim();
    return { before, target };
}

async function ensureFastForward(folder, head, target, signal) {
    try {
        await git(folder, ['merge-base', '--is-ancestor', head, target], signal);
    } catch (error) {
        if (error.code === 1) {
            throw new Hold('로컬 커밋이 원격과 갈라져 있어 안전하게 보류했어요.');
        }
        throw error;
    }
}

function handleError(error, fallback, signal) {
    if (isAborted(error, signal)) return { status: 'cancelled' };
    if (error instanceof Hold) return { status: 'held', detail: error.message };
    let message = fallback;
    if (error.code === 'ENOENT' && error.path === 'git') {
        message = '서버에서 Git을 찾을 수 없어요. Git 설치와 PATH를 확인해 주세요.';
    } else if (error.killed || error.code === 'ETIMEDOUT') {
        message = 'Git 응답 시간이 초과됐어요. 잠시 후 다시 시도해 주세요.';
    } else {
        const hint = summarizeStderr(error);
        if (hint) message = `${fallback} (${hint})`;
    }
    return { status: 'failed', detail: message };
}

export async function checkExtension(folder, signal) {
    let stage = '저장소 상태를 확인하지 못했어요.';
    try {
        stage = '원격 저장소에 연결하지 못했어요.';
        const { before, target } = await inspectAndFetch(folder, signal);
        if (target === before.head) return { status: 'current', behind: 0, commits: [] };

        stage = '브랜치 기록을 비교하지 못했어요.';
        await ensureFastForward(folder, before.head, target, signal);
        const { behind, commits } = await readIncomingCommits(folder, before.head, target, signal);
        return { status: 'available', behind, commits };
    } catch (error) {
        return handleError(error, stage, signal);
    }
}

export async function updateExtension(folder, signal) {
    let stage = '저장소 상태를 확인하지 못했어요.';
    try {
        stage = '원격 저장소에 연결하지 못했어요.';
        const { before, target } = await inspectAndFetch(folder, signal);
        if (target === before.head) return { status: 'current', behind: 0, commits: [] };

        stage = '브랜치 상태를 확인하지 못했어요.';
        await assertIdleRepository(folder, signal);
        const now = await readCheckout(folder, signal);
        if (before.branch !== now.branch || before.head !== now.head || before.upstream !== now.upstream) {
            throw new Hold('확인하는 동안 브랜치가 바뀌어 보류했어요. 다시 시도해 주세요.');
        }
        await ensureFastForward(folder, now.head, target, signal);
        const { behind, commits } = await readIncomingCommits(folder, now.head, target, signal);

        stage = '업데이트를 적용하지 못했어요.';
        await git(folder, ['merge', '--ff-only', '--no-autostash', '--no-edit', '--no-stat', '--no-overwrite-ignore', target], signal);
        const manifest = await readManifest(folder).catch(() => null);
        return {
            status: 'updated',
            version: String(manifest?.version ?? ''),
            behind,
            commits,
        };
    } catch (error) {
        return handleError(error, stage, signal);
    }
}

export async function getExtensionInfo(entry) {
    const manifest = (await readManifest(entry.folder).catch(() => null)) || {};
    const homeUrl = toWebUrl(manifest.homePage || manifest.homepage || '');
    const info = {
        id: entry.id,
        dirName: entry.dirName,
        name: entry.name,
        scope: entry.scope,
        version: String(manifest.version ?? entry.version ?? ''),
        author: typeof manifest.author === 'string' ? manifest.author.trim() : '',
        repoUrl: '',
        homeUrl,
        branch: '',
        commitHash: '',
        commitDate: '',
        commitSubject: '',
        reason: entry.reason,
        canDelete: Boolean(entry.writable && entry.dirName !== 'st-batch-updater'),
    };

    const gitDir = await statIfPresent(path.join(entry.folder, '.git'));
    if (!gitDir?.isDirectory()) return info;

    try {
        const top = (await git(entry.folder, ['rev-parse', '--show-toplevel'])).trimEnd();
        if (await fs.realpath(top) !== entry.folder) return info;

        const branch = (await git(entry.folder, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
        if (branch && branch !== 'HEAD') info.branch = branch;

        const log = (await git(entry.folder, ['log', '-1', '--format=%h%x00%cs%x00%s'])).trimEnd();
        const [hash, date, subject] = log.split('\0');
        info.commitHash = hash || '';
        info.commitDate = date || '';
        info.commitSubject = subject || '';

        let remoteName = '';
        if (info.branch) {
            remoteName = (await git(entry.folder, ['for-each-ref', '--format=%(upstream:remotename)', '--', 'refs/heads/' + info.branch]).catch(() => '')).trim();
        }
        if (!remoteName || remoteName === '.') {
            const remotes = (await git(entry.folder, ['remote']).catch(() => ''))
                .split(/\r?\n/)
                .map(name => name.trim())
                .filter(Boolean);
            remoteName = remotes.includes('origin') ? 'origin' : (remotes[0] || '');
        }
        if (remoteName) {
            const rawUrl = (await git(entry.folder, ['remote', 'get-url', remoteName]).catch(() => '')).trim();
            info.repoUrl = toWebUrl(rawUrl);
        }
    } catch {
        // Return manifest metadata even if git metadata cannot be read.
    }
    return info;
}

async function makeWritableRecursive(target) {
    const stat = await fs.lstat(target);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
        await fs.chmod(target, 0o777).catch(() => {});
        const children = await fs.readdir(target);
        for (const child of children) {
            await makeWritableRecursive(path.join(target, child)).catch(() => {});
        }
    } else {
        await fs.chmod(target, 0o666).catch(() => {});
    }
}

export async function deleteExtensionFolder(entry) {
    if (!entry.writable) throw new Error('이 확장을 삭제할 권한이 없어요.');
    if (entry.dirName === 'st-batch-updater') {
        throw new Error('서버를 종료한 뒤 설치한 위치에서 UI 확장과 서버 플러그인의 st-batch-updater 폴더를 각각 삭제해 주세요.');
    }
    const realRoot = await fs.realpath(entry.root);
    const realFolder = await fs.realpath(entry.folder);
    const manifest = await statIfPresent(path.join(realFolder, 'manifest.json'));
    if (path.dirname(realFolder) !== realRoot || !manifest?.isFile()) {
        throw new Error('확장 폴더 경로를 확인할 수 없어 삭제를 중단했어요.');
    }
    try {
        await fs.rm(realFolder, { recursive: true, force: false });
    } catch (error) {
        if (error.code === 'EPERM' || error.code === 'EACCES') {
            await makeWritableRecursive(realFolder);
            await fs.rm(realFolder, { recursive: true, force: false });
        } else {
            throw error;
        }
    }
}
