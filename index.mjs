import { randomUUID } from 'node:crypto';
import { PUBLIC_DIRECTORIES } from '../../src/constants.js';
import { getConfigValue } from '../../src/util.js';
import { checkExtension, deleteExtensionFolder, getExtensionInfo, listExtensions, updateExtension } from './repository.mjs';

export const info = {
    id: 'st-batch-updater',
    name: '확장 일괄 업데이트',
    description: '설치된 실리태번 UI 확장의 업데이트를 확인하고 선택한 항목만 안전하게 적용합니다.',
};

const workers = 4;
const latest = new Map();
const caches = new Map();
const controllers = new Map();
const pending = [];
const activeFolders = new Set();
const changedAt = new Map();
let globalChangedAt = 0;

function userCache(handle) {
    let map = caches.get(handle);
    if (!map) {
        map = new Map();
        caches.set(handle, map);
    }
    return map;
}

async function inventory(user) {
    const [local, global] = await Promise.all([
        listExtensions(user.directories.extensions, 'local', true),
        listExtensions(PUBLIC_DIRECTORIES.globalExtensions, 'global', user.profile.admin === true),
    ]);
    return [...local, ...global].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

function state(handle) {
    const cache = caches.get(handle);
    return {
        serverTime: Date.now(),
        changedAt: Math.max(changedAt.get(handle) || 0, globalChangedAt),
        job: latest.get(handle) ?? null,
        results: cache ? Object.fromEntries(cache) : {},
    };
}

function pump() {
    while (activeFolders.size < workers) {
        const index = pending.findIndex(task => !activeFolders.has(task.entry.folder));
        if (index < 0) return;
        const [task] = pending.splice(index, 1);
        if (task.job.cancelled) {
            task.row.status = 'cancelled';
            task.job.done++;
            task.job.finished = task.job.done === task.job.items.length;
            continue;
        }
        activeFolders.add(task.entry.folder);
        task.row.status = 'running';
        void run(task);
    }
}

async function run({ entry, row, job, handle }) {
    const controller = new AbortController();
    let set = controllers.get(job.id);
    if (!set) {
        set = new Set();
        controllers.set(job.id, set);
    }
    set.add(controller);

    try {
        if (job.cancelled) {
            row.status = 'cancelled';
            return;
        }
        const workerFn = job.mode === 'check' ? checkExtension : updateExtension;
        const outcome = await workerFn(entry.folder, controller.signal);
        Object.assign(row, outcome);
        if (outcome.status !== 'cancelled') {
            userCache(handle).set(entry.id, { ...outcome, mode: job.mode, checkedAt: Date.now() });
        }
        if (outcome.status === 'updated') {
            const now = Date.now();
            if (entry.scope === 'global') globalChangedAt = now;
            else changedAt.set(handle, now);
        }
    } catch {
        const fallback = { status: 'failed', detail: '처리 중 오류가 발생했어요. 다시 시도해 주세요.' };
        Object.assign(row, fallback);
        userCache(handle).set(entry.id, { ...fallback, mode: job.mode, checkedAt: Date.now() });
    } finally {
        set.delete(controller);
        if (!set.size) controllers.delete(job.id);
        job.done++;
        job.finished = job.done === job.items.length;
        activeFolders.delete(entry.folder);
        pump();
    }
}

export async function init(router) {
    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (!getConfigValue('extensions.enabled', true, 'boolean')) return res.sendStatus(404);
        if (!req.user?.profile?.handle || !req.user.directories?.extensions) return res.sendStatus(403);
        next();
    });

    router.get('/panel', async (req, res) => {
        try {
            const entries = await inventory(req.user);
            const validIds = new Set(entries.map(entry => entry.id));
            const cache = caches.get(req.user.profile.handle);
            if (cache) {
                for (const id of cache.keys()) {
                    if (!validIds.has(id)) cache.delete(id);
                }
            }
            const items = entries.map(({ folder, root, ...item }) => item);
            res.json({ items, ...state(req.user.profile.handle) });
        } catch {
            res.status(500).json({ error: '설치된 확장 폴더를 읽을 수 없어요. 폴더 읽기 권한을 확인해 주세요.' });
        }
    });

    router.get('/job', (req, res) => res.json(state(req.user.profile.handle)));

    router.get('/info', async (req, res) => {
        const id = typeof req.query.id === 'string' ? req.query.id : '';
        if (!id) return res.status(400).json({ error: '확인할 확장을 지정해 주세요.' });
        try {
            const entries = await inventory(req.user);
            const entry = entries.find(item => item.id === id);
            if (!entry) return res.status(404).json({ error: '확장을 찾을 수 없어요. 이미 삭제되었을 수 있어요.' });
            res.json(await getExtensionInfo(entry));
        } catch {
            res.status(500).json({ error: '확장 세부정보를 읽지 못했어요.' });
        }
    });

    router.post('/delete', async (req, res) => {
        const handle = req.user.profile.handle;
        const id = typeof req.body?.id === 'string' ? req.body.id : '';
        if (!id) return res.status(400).json({ error: '삭제할 확장을 지정해 주세요.' });

        const activeJob = latest.get(handle);
        if (activeJob && !activeJob.finished) {
            return res.status(409).json({ error: '업데이트 작업이 진행 중일 때는 삭제할 수 없어요.' });
        }
        try {
            const entries = await inventory(req.user);
            const entry = entries.find(item => item.id === id);
            if (!entry) return res.status(404).json({ error: '확장을 찾을 수 없어요. 이미 삭제되었을 수 있어요.' });
            if (activeFolders.has(entry.folder)) {
                return res.status(409).json({ error: '다른 작업에서 사용 중이라 지금은 삭제할 수 없어요.' });
            }
            await deleteExtensionFolder(entry);
            caches.get(handle)?.delete(entry.id);
            const now = Date.now();
            if (entry.scope === 'global') globalChangedAt = now;
            else changedAt.set(handle, now);
            res.json({ deleted: entry.id, ...state(handle) });
        } catch (error) {
            res.status(400).json({ error: error?.message || '확장을 삭제하지 못했어요. 폴더 권한이나 사용 중인 파일을 확인해 주세요.' });
        }
    });

    router.post('/job/cancel', (req, res) => {
        const handle = req.user.profile.handle;
        const job = latest.get(handle);
        if (job && !job.finished) {
            job.cancelled = true;
            for (let i = pending.length - 1; i >= 0; i--) {
                if (pending[i].job.id !== job.id) continue;
                const [task] = pending.splice(i, 1);
                task.row.status = 'cancelled';
                job.done++;
            }
            const active = controllers.get(job.id);
            if (active) {
                for (const controller of active) controller.abort();
            }
            job.finished = job.done === job.items.length;
        }
        res.json(state(handle));
    });

    router.post('/jobs', async (req, res) => {
        const handle = req.user.profile.handle;
        const { ids, mode = 'check' } = req.body ?? {};
        if ((mode !== 'check' && mode !== 'update') ||
            !Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) {
            return res.status(400).json({ error: '대상 확장을 선택해 주세요.' });
        }
        const previous = latest.get(handle);
        if (previous && !previous.finished) {
            return res.status(409).json(state(handle));
        }
        try {
            const entries = new Map((await inventory(req.user)).map(entry => [entry.id, entry]));
            const selected = Array.from(new Set(ids), id => entries.get(id)).filter(entry => entry && !entry.reason);
            if (!selected.length) {
                return res.status(400).json({ error: '처리할 수 있는 Git 확장이 없어요.' });
            }
            const current = latest.get(handle);
            if (current && !current.finished) {
                return res.status(409).json(state(handle));
            }
            const job = {
                id: randomUUID(),
                mode,
                finished: false,
                cancelled: false,
                done: 0,
                items: [],
            };
            latest.set(handle, job);
            for (const entry of selected) {
                const row = { id: entry.id, status: 'queued' };
                job.items.push(row);
                pending.push({ entry, row, job, handle });
            }
            pump();
            res.status(202).json(state(handle));
        } catch {
            res.status(500).json({ error: '작업을 시작할 수 없어요. 확장 폴더를 확인해 주세요.' });
        }
    });
}
