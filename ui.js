import { getRequestHeaders as fallbackHeaders } from '../../../../script.js';

const api = '/api/plugins/st-batch-updater';
const STORAGE_KEY = 'stbu_locked_extensions_v1';

const rows = new Map();
const results = new Map();
const lockedIds = new Set();
const toggledInSession = new Set();

let dialog, list, listWrap, emptyState, searchInput, master, showDisabledBox, showManualBox;
let showDisabledWrap, showManualWrap, showDisabledCount, showManualCount;
let tabAll, tabAvailable, tabIssues;
let checkBtn, updateBtn, cancelBtn, retryBtn, applyBtn, statusText, progress, errorText;
let infoOverlay, infoTitle, infoBody, infoError, infoDeleteWrap, infoDeleteBtn, infoConfirmWrap, infoConfirmBtn, infoCancelBtn, infoNotice;

let job = null;
let loaded = false;
let submitting = false;
let needsReload = false;
let settingsSavedAt = 0;
let activeFilter = 'all';
let duplicateNames = new Set();
let lastCompletedJobId = null;
let timer, generation = 0;
let infoToken = 0;
let activeInfoItem = null;
let deleting = false;
let scrollPosition = 0;
let rowNumber = 0;

function getContext() {
    return globalThis.SillyTavern?.getContext?.() || null;
}

function getHeaders() {
    const ctx = getContext();
    return (ctx?.getRequestHeaders || fallbackHeaders)();
}

function getDisabledSet() {
    const list = getContext()?.extensionSettings?.disabledExtensions;
    return new Set(Array.isArray(list) ? list : []);
}

function isDisabledItem(item, disabledSet) {
    const dir = item.dirName || item.id.slice(item.scope.length + 1);
    return disabledSet.has('third-party/' + dir) || disabledSet.has(dir);
}

function saveExtensionSettingsNow() {
    const ctx = getContext();
    if (!ctx) return null;
    if (typeof ctx.saveSettings === 'function') {
        settingsSavedAt = 0;
        return ctx.saveSettings();
    }
    if (typeof ctx.saveSettingsDebounced === 'function') {
        settingsSavedAt = Date.now();
        ctx.saveSettingsDebounced();
    }
    return null;
}

function setExtensionDisabled(item, nextDisabled) {
    const ctx = getContext();
    if (!ctx?.extensionSettings) {
        showError('실리태번 설정에 접근할 수 없어 비활성화 상태를 바꿀 수 없어요.');
        return false;
    }
    if (!Array.isArray(ctx.extensionSettings.disabledExtensions)) {
        ctx.extensionSettings.disabledExtensions = [];
    }
    const dir = item.dirName || item.id.slice(item.scope.length + 1);
    const fullName = 'third-party/' + dir;
    const targets = new Set([fullName, dir]);
    const filtered = ctx.extensionSettings.disabledExtensions.filter(name => !targets.has(name));
    if (nextDisabled) filtered.push(fullName);
    ctx.extensionSettings.disabledExtensions = filtered;
    saveExtensionSettingsNow();
    return true;
}

function removeFromDisabledSettings(item) {
    const ctx = getContext();
    const arr = ctx?.extensionSettings?.disabledExtensions;
    if (!Array.isArray(arr)) return;
    const dir = item.dirName || item.id.slice(item.scope.length + 1);
    const targets = new Set(['third-party/' + dir, dir]);
    const next = arr.filter(name => !targets.has(name));
    if (next.length !== arr.length) {
        ctx.extensionSettings.disabledExtensions = next;
        saveExtensionSettingsNow();
    }
}

function loadLockedIds() {
    lockedIds.clear();
    const ctx = getContext();
    const fromSettings = ctx?.extensionSettings?.stBatchUpdater?.locked;
    if (Array.isArray(fromSettings)) {
        for (const id of fromSettings) if (typeof id === 'string') lockedIds.add(id);
        return;
    }
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) {
            for (const id of parsed) if (typeof id === 'string') lockedIds.add(id);
        }
    } catch {
        // Ignore storage read failures.
    }
}

function saveLockedIds() {
    const arr = [...lockedIds];
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
    } catch {
        // Ignore storage write failures.
    }
    const ctx = getContext();
    if (ctx?.extensionSettings) {
        ctx.extensionSettings.stBatchUpdater = {
            ...(ctx.extensionSettings.stBatchUpdater || {}),
            locked: arr,
        };
        saveExtensionSettingsNow();
    }
}

function setText(node, value) {
    if (node.textContent !== value) node.textContent = value;
}

async function request(route, options = {}) {
    const response = await fetch(api + route, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: getHeaders(),
        ...options,
    });
    const payload = await response.json().catch(() => null);
    if (response.status === 409 && payload?.job) return payload;
    if (!response.ok || !payload) {
        const messages = {
            403: '계정 권한을 확인하거나 실리태번에 다시 로그인해 주세요.',
            404: '서버 플러그인을 찾을 수 없어요. plugins 폴더와 config.yaml의 enableServerPlugins 설정을 확인하고 서버를 재시작해 주세요.',
        };
        throw new Error(payload?.error || messages[response.status] || '서버와 연결할 수 없어요. 서버 실행 상태를 확인해 주세요.');
    }
    return payload;
}

function showError(message = '') {
    setText(errorText, message);
    errorText.hidden = !message;
}

function running() {
    return Boolean(job && !job.finished);
}

function getRowStatus(row) {
    if (row.item.reason) return 'unavailable';
    const live = job?.items?.find(item => item.id === row.item.id);
    if (live && (live.status === 'queued' || live.status === 'running')) return live.status;
    if (lockedIds.has(row.item.id)) return 'locked';
    return results.get(row.item.id)?.status || 'idle';
}

function statusRank(row) {
    const kind = getRowStatus(row);
    const ranks = {
        running: 0,
        available: 1,
        updated: 2,
        failed: 3,
        held: 4,
        queued: 5,
        current: 6,
        idle: 7,
        locked: 8,
        unavailable: 9,
    };
    return ranks[kind] ?? 7;
}

function isSelectable(row) {
    return !row.item.reason && !lockedIds.has(row.item.id);
}

function isRowVisible(row) {
    const item = row.item;
    const status = getRowStatus(row);

    if (item.reason && !showManualBox.checked) return false;
    if (row.disabled && !showDisabledBox.checked && !toggledInSession.has(item.id) && status !== 'available' && status !== 'updated') return false;

    if (activeFilter === 'available' && status !== 'available') return false;
    if (activeFilter === 'issues' && status !== 'held' && status !== 'failed') return false;

    const query = searchInput.value.trim().toLowerCase();
    if (query) {
        const dir = (item.dirName || item.id).toLowerCase();
        if (!item.name.toLowerCase().includes(query) && !dir.includes(query)) return false;
    }
    return true;
}

function getAvailableRows() {
    return [...rows.values()].filter(row => isSelectable(row) && results.get(row.item.id)?.status === 'available');
}

function getCheckTargetIds() {
    return [...rows.values()]
        .filter(row => isSelectable(row) && (!row.disabled || showDisabledBox.checked))
        .map(row => row.item.id);
}

function getRetryIds() {
    return [...rows.values()]
        .filter(row => isSelectable(row) && results.get(row.item.id)?.status === 'failed')
        .map(row => row.item.id);
}

function sortRows() {
    const ordered = [...rows.values()].sort((a, b) => {
        const diff = statusRank(a) - statusRank(b);
        if (diff !== 0) return diff;
        return a.item.name.localeCompare(b.item.name, 'ko');
    });
    for (const row of ordered) list.append(row.el);
}

function paintRow(row) {
    const item = row.item;
    const isLocked = !item.reason && lockedIds.has(item.id);
    const kind = getRowStatus(row);
    const result = results.get(item.id);

    setText(row.name, item.name);
    const dir = item.dirName || item.id.slice(item.scope.length + 1);
    row.name.title = dir + (item.version ? ' (v' + item.version + ')' : '');

    row.scopeTag.hidden = !duplicateNames.has(item.name);
    if (!row.scopeTag.hidden) setText(row.scopeTag, item.scope === 'local' ? '개인' : '공용');

    row.disabledTag.hidden = !row.disabled;
    row.el.classList.toggle('is-disabled', row.disabled);
    row.el.classList.toggle('is-locked', isLocked);
    row.el.dataset.status = kind;

    const isSelf = dir === 'st-batch-updater';
    row.powerBtn.hidden = isSelf;
    row.powerBtn.classList.toggle('is-on', !row.disabled);
    row.powerBtn.setAttribute('aria-pressed', String(!row.disabled));
    row.powerBtn.title = row.disabled
        ? '확장 활성화 (새로고침 후 적용)'
        : '확장 비활성화 (새로고침 후 적용)';

    row.lockBtn.hidden = Boolean(item.reason);
    row.lockBtn.setAttribute('aria-pressed', String(isLocked));
    row.lockBtn.title = isLocked ? '보호 해제 (업데이트 대상에 포함)' : '업데이트 보호 (일괄 업데이트에서 제외)';
    row.lockIcon.className = isLocked ? 'fa-solid fa-lock' : 'fa-solid fa-lock-open';

    let labelText = '';
    let detailLines = [];
    if (item.reason) {
        labelText = item.reason;
    } else if (kind === 'locked') {
        labelText = '보호됨';
    } else if (kind === 'queued') {
        labelText = '대기 중';
    } else if (kind === 'running') {
        labelText = job?.mode === 'update' ? '업데이트 중…' : '확인 중…';
    } else if (kind === 'current') {
        labelText = '최신';
    } else if (kind === 'available') {
        const count = result?.behind || 0;
        labelText = count > 0 ? `업데이트 (+${count})` : '업데이트 있음';
        detailLines = result?.commits || [];
    } else if (kind === 'updated') {
        const count = result?.behind || 0;
        labelText = count > 0 ? `완료 (+${count})` : '업데이트 완료';
        detailLines = result?.commits || [];
    } else if (kind === 'held') {
        labelText = '보류';
        if (result?.detail) detailLines = [result.detail];
    } else if (kind === 'failed') {
        labelText = '실패';
        if (result?.detail) detailLines = [result.detail];
    }

    const hasDetail = detailLines.length > 0;
    row.badge.hidden = hasDetail;
    row.detail.hidden = !hasDetail;
    if (!hasDetail) row.detail.open = false;
    setText(row.badge, labelText);
    setText(row.summary, labelText);
    if (hasDetail) {
        row.detailBody.textContent = '';
        for (const line of detailLines) {
            const p = document.createElement('p');
            p.textContent = line;
            row.detailBody.append(p);
        }
    }
}

function applyVisibilityAndSync() {
    const busy = !loaded || submitting || running();
    let visibleCount = 0;
    let visibleSelectable = 0;
    let visibleChecked = 0;

    let disabledTotal = 0;
    let manualTotal = 0;
    let availableCount = 0;
    let issueCount = 0;
    let lockedCount = 0;
    let currentCount = 0;
    let updatedCount = 0;
    let allTabCount = 0;

    for (const row of rows.values()) {
        if (row.item.reason) manualTotal++;
        else if (row.disabled) disabledTotal++;
        if (!row.item.reason && lockedIds.has(row.item.id)) lockedCount++;

        const status = getRowStatus(row);
        if (status === 'available') availableCount++;
        else if (status === 'held' || status === 'failed') issueCount++;
        else if (status === 'current') currentCount++;
        else if (status === 'updated') updatedCount++;

        const inBaseSet = (!row.item.reason || showManualBox.checked) &&
            (!row.disabled || showDisabledBox.checked || toggledInSession.has(row.item.id) || status === 'available' || status === 'updated');
        if (inBaseSet) allTabCount++;

        const visible = isRowVisible(row);
        row.el.hidden = !visible;
        if (visible) visibleCount++;

        const selectable = isSelectable(row);
        row.box.disabled = busy || !selectable;
        if (!selectable) row.box.checked = false;
        row.powerBtn.disabled = busy;
        row.lockBtn.disabled = busy;

        if (visible && selectable) {
            visibleSelectable++;
            if (row.box.checked) visibleChecked++;
        }
    }

    emptyState.hidden = !loaded || visibleCount > 0;
    if (!emptyState.hidden) {
        setText(emptyState, rows.size ? '조건에 맞는 확장이 없어요.' : '설치된 확장이 없어요.');
    }

    showDisabledWrap.hidden = disabledTotal === 0;
    setText(showDisabledCount, String(disabledTotal));
    showManualWrap.hidden = manualTotal === 0;
    setText(showManualCount, String(manualTotal));

    setText(tabAll, `전체 (${allTabCount})`);
    setText(tabAvailable, `업뎃 가능 (${availableCount})`);
    setText(tabIssues, `보류·실패 (${issueCount})`);
    tabAvailable.classList.toggle('has-items', availableCount > 0);
    tabIssues.classList.toggle('has-items', issueCount > 0);

    master.checked = visibleSelectable > 0 && visibleChecked === visibleSelectable;
    master.indeterminate = visibleChecked > 0 && visibleChecked < visibleSelectable;
    master.disabled = busy || visibleSelectable === 0;

    const availableRows = getAvailableRows();
    const chosenAvailable = availableRows.filter(row => row.box.checked);
    const allSelectableChecked = [...rows.values()].filter(row => isSelectable(row) && row.box.checked && (!row.disabled || showDisabledBox.checked));
    const hasStage2 = availableRows.length > 0;

    if (hasStage2) {
        updateBtn.hidden = false;
        updateBtn.disabled = busy || chosenAvailable.length === 0;
        updateBtn.classList.add('stbu-primary');
        setText(updateBtn, `선택 업데이트 (${chosenAvailable.length})`);

        const recheckCount = getCheckTargetIds().length;
        checkBtn.hidden = false;
        checkBtn.disabled = busy || recheckCount === 0;
        checkBtn.classList.remove('stbu-primary');
        setText(checkBtn, '전체 다시 확인');
    } else {
        updateBtn.hidden = true;
        checkBtn.hidden = false;
        checkBtn.disabled = busy || allSelectableChecked.length === 0;
        checkBtn.classList.add('stbu-primary');
        setText(checkBtn, allSelectableChecked.length ? `업데이트 확인 (${allSelectableChecked.length})` : '업데이트 확인');
    }

    cancelBtn.hidden = !running();
    cancelBtn.disabled = !running();

    const retries = getRetryIds();
    retryBtn.hidden = running() || retries.length === 0;
    retryBtn.disabled = busy;
    setText(retryBtn, `실패만 재시도 (${retries.length})`);

    applyBtn.hidden = !needsReload;
    applyBtn.disabled = busy;
    applyBtn.classList.toggle('stbu-primary', needsReload && !hasStage2);

    progress.hidden = !running();
    if (running()) {
        progress.max = Math.max(1, job.items.length);
        progress.value = job.done;
        const verb = job.mode === 'update' ? '업데이트 적용 중' : '업데이트 확인 중';
        setText(statusText, `${verb} ${job.done} / ${job.items.length}개`);
    } else if (!loaded) {
        setText(statusText, '확장 목록을 불러오는 중…');
    } else if (job?.cancelled) {
        setText(statusText, `작업이 중지됐어요 · 업뎃 가능 ${availableCount} · 보류·실패 ${issueCount}`);
    } else if (availableCount || updatedCount || currentCount || issueCount) {
        const parts = [];
        if (availableCount) parts.push(`업뎃 가능 ${availableCount}`);
        if (updatedCount) parts.push(`완료 ${updatedCount}`);
        if (currentCount) parts.push(`최신 ${currentCount}`);
        if (issueCount) parts.push(`보류·실패 ${issueCount}`);
        if (lockedCount) parts.push(`보호 ${lockedCount}`);
        setText(statusText, parts.join(' · '));
    } else {
        const gitCount = [...rows.values()].filter(row => !row.item.reason).length;
        const activeGit = [...rows.values()].filter(row => !row.item.reason && !row.disabled).length;
        const extra = lockedCount ? ` · 보호 ${lockedCount}` : '';
        setText(statusText, gitCount
            ? `Git 확장 ${gitCount}개 (활성 ${activeGit}개${extra})`
            : 'Git으로 업데이트할 수 있는 확장이 없어요.');
    }
}

function addInfoField(label, valueNodeOrText) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    if (valueNodeOrText instanceof Node) dd.append(valueNodeOrText);
    else dd.textContent = valueNodeOrText;
    infoBody.append(dt, dd);
}

function closeInfoPanel() {
    infoToken++;
    activeInfoItem = null;
    deleting = false;
    infoOverlay.hidden = true;
}

function resetDeleteConfirm() {
    infoDeleteBtn.hidden = false;
    infoConfirmWrap.hidden = true;
    infoDeleteBtn.disabled = running() || deleting;
    infoConfirmBtn.disabled = false;
    infoCancelBtn.disabled = false;
}

async function openInfoPanel(item) {
    const token = ++infoToken;
    activeInfoItem = item;
    deleting = false;
    setText(infoTitle, item.name);
    infoBody.textContent = '';
    setText(infoError, '');
    infoError.hidden = true;
    infoDeleteWrap.hidden = true;
    infoNotice.hidden = true;
    addInfoField('상태', '세부정보를 불러오는 중…');
    infoOverlay.hidden = false;

    try {
        const data = await request('/info?id=' + encodeURIComponent(item.id));
        if (token !== infoToken || infoOverlay.hidden) return;
        infoBody.textContent = '';

        const primaryUrl = data.repoUrl || data.homeUrl;
        if (primaryUrl) {
            const link = document.createElement('a');
            link.href = primaryUrl;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.className = 'stbu-repo-link';
            link.textContent = primaryUrl;
            const icon = document.createElement('i');
            icon.className = 'fa-solid fa-arrow-up-right-from-square';
            link.append(' ', icon);
            addInfoField(data.repoUrl ? '저장소' : '홈페이지', link);
        } else {
            addInfoField('저장소', '연결된 저장소 주소가 없어요.');
        }

        if (data.author) addInfoField('작성자', data.author);
        if (data.version) addInfoField('버전', data.version);

        if (data.branch || data.commitHash) {
            const parts = [];
            if (data.branch) parts.push(data.branch);
            if (data.commitHash) parts.push(data.commitHash);
            if (data.commitDate) parts.push(`(${data.commitDate})`);
            addInfoField('브랜치', parts.join(' · '));
        }
        if (data.commitSubject) addInfoField('최근 커밋', data.commitSubject);

        const scopeLabel = data.scope === 'local' ? '개인' : '공용';
        addInfoField('폴더', `${data.dirName} (${scopeLabel})`);

        if (data.canDelete) {
            infoDeleteWrap.hidden = false;
            resetDeleteConfirm();
            if (running()) {
                infoNotice.hidden = false;
                setText(infoNotice, '업데이트 작업이 끝난 뒤 삭제할 수 있어요.');
            }
        } else {
            infoNotice.hidden = false;
            setText(infoNotice, data.dirName === 'st-batch-updater'
                ? '서버를 종료한 뒤 설치한 위치에서 UI 확장과 서버 플러그인의 st-batch-updater 폴더를 각각 삭제해 주세요.'
                : '삭제 권한이 없는 확장이에요.');
        }
    } catch (error) {
        if (token !== infoToken || infoOverlay.hidden) return;
        infoBody.textContent = '';
        setText(infoError, error.message || '세부정보를 불러오지 못했어요.');
        infoError.hidden = false;
    }
}

async function confirmDeleteActive() {
    if (!activeInfoItem || deleting || running()) return;
    const targetItem = activeInfoItem;
    deleting = true;
    infoConfirmBtn.disabled = true;
    infoCancelBtn.disabled = true;
    infoError.hidden = true;
    setText(infoConfirmBtn, '삭제 중…');

    try {
        const data = await request('/delete', {
            method: 'POST',
            body: JSON.stringify({ id: targetItem.id }),
        });
        const row = rows.get(targetItem.id);
        if (row) {
            row.el.remove();
            rows.delete(targetItem.id);
        }
        results.delete(targetItem.id);
        if (lockedIds.delete(targetItem.id)) saveLockedIds();
        removeFromDisabledSettings(targetItem);
        needsReload = true;
        closeInfoPanel();
        accept(data);
    } catch (error) {
        deleting = false;
        setText(infoConfirmBtn, '삭제 확인');
        resetDeleteConfirm();
        setText(infoError, error.message || '확장을 삭제하지 못했어요.');
        infoError.hidden = false;
    }
}

function makeRow(item, disabled) {
    const el = document.createElement('li');
    el.className = 'stbu-row';
    el.innerHTML =
        '<input type="checkbox" class="stbu-check">' +
        '<label class="stbu-name">' +
            '<span class="stbu-title"></span>' +
            '<span class="stbu-tag stbu-scope" hidden></span>' +
            '<span class="stbu-tag stbu-disabled" hidden>비활성</span>' +
        '</label>' +
        '<div class="stbu-result"><span></span><details hidden><summary></summary><div class="stbu-detail-body"></div></details></div>' +
        '<div class="stbu-actions">' +
            '<button type="button" class="stbu-icon-btn stbu-power" aria-label="확장 활성화 전환"><i class="fa-solid fa-power-off"></i></button>' +
            '<button type="button" class="stbu-icon-btn stbu-info-btn" title="세부정보 및 삭제" aria-label="세부정보"><i class="fa-solid fa-circle-info"></i></button>' +
            '<button type="button" class="stbu-icon-btn stbu-lock" aria-label="업데이트 보호"><i class="fa-solid fa-lock-open"></i></button>' +
        '</div>';

    const box = el.querySelector('.stbu-check');
    const label = el.querySelector('.stbu-name');
    const powerBtn = el.querySelector('.stbu-power');
    const infoBtn = el.querySelector('.stbu-info-btn');
    const lockBtn = el.querySelector('.stbu-lock');
    const lockIcon = lockBtn.querySelector('i');
    box.id = 'stbu-opt-' + (++rowNumber);
    label.htmlFor = box.id;

    const row = {
        item,
        disabled,
        el,
        box,
        name: el.querySelector('.stbu-title'),
        scopeTag: el.querySelector('.stbu-scope'),
        disabledTag: el.querySelector('.stbu-disabled'),
        badge: el.querySelector('.stbu-result > span'),
        detail: el.querySelector('.stbu-result details'),
        summary: el.querySelector('.stbu-result summary'),
        detailBody: el.querySelector('.stbu-detail-body'),
        powerBtn,
        infoBtn,
        lockBtn,
        lockIcon,
    };

    box.checked = !item.reason && !disabled && !lockedIds.has(item.id);
    box.addEventListener('change', applyVisibilityAndSync);

    powerBtn.addEventListener('click', () => {
        const dir = row.item.dirName || row.item.id.slice(row.item.scope.length + 1);
        if (dir === 'st-batch-updater' || running()) return;
        const nextDisabled = !row.disabled;
        if (!setExtensionDisabled(row.item, nextDisabled)) return;
        row.disabled = nextDisabled;
        toggledInSession.add(row.item.id);
        if (nextDisabled && !showDisabledBox.checked && results.get(row.item.id)?.status !== 'available') {
            row.box.checked = false;
        }
        needsReload = true;
        paintRow(row);
        applyVisibilityAndSync();
    });

    infoBtn.addEventListener('click', () => void openInfoPanel(row.item));

    lockBtn.addEventListener('click', () => {
        if (row.item.reason || running()) return;
        if (lockedIds.has(row.item.id)) {
            lockedIds.delete(row.item.id);
            if (results.get(row.item.id)?.status === 'available') row.box.checked = true;
        } else {
            lockedIds.add(row.item.id);
            row.box.checked = false;
        }
        saveLockedIds();
        paintRow(row);
        applyVisibilityAndSync();
    });

    return row;
}

function syncCatalog(items) {
    const disabledSet = getDisabledSet();
    const nameCounts = new Map();
    for (const item of items) nameCounts.set(item.name, (nameCounts.get(item.name) || 0) + 1);
    duplicateNames = new Set([...nameCounts].filter(([, count]) => count > 1).map(([name]) => name));

    const nextIds = new Set(items.map(item => item.id));
    for (const [id, row] of rows) {
        if (nextIds.has(id)) continue;
        row.el.remove();
        rows.delete(id);
        results.delete(id);
    }

    for (const item of items) {
        const disabled = isDisabledItem(item, disabledSet);
        let row = rows.get(item.id);
        if (!row) {
            row = makeRow(item, disabled);
            rows.set(item.id, row);
            list.append(row.el);
        } else {
            row.item = item;
            row.disabled = disabled;
            if (item.reason || lockedIds.has(item.id)) row.box.checked = false;
        }
    }
}

function accept(data, { fromInitialLoad = false } = {}) {
    const prevRunning = running();
    job = data.job || null;

    if (data.results && typeof data.results === 'object') {
        results.clear();
        for (const [id, value] of Object.entries(data.results)) {
            results.set(id, value);
        }
    }
    if (data.changedAt && data.serverTime - data.changedAt < performance.now()) {
        needsReload = true;
    }

    const justFinished = Boolean(job?.finished && job.id !== lastCompletedJobId);
    if (justFinished) {
        lastCompletedJobId = job.id;
    }

    for (const row of rows.values()) paintRow(row);

    const availableRows = getAvailableRows();
    if ((justFinished && job.mode === 'check') || (fromInitialLoad && availableRows.length > 0)) {
        if (availableRows.length > 0) {
            for (const row of rows.values()) {
                row.box.checked = isSelectable(row) && results.get(row.item.id)?.status === 'available';
            }
        }
    } else if (justFinished && job.mode === 'update') {
        if (availableRows.length > 0) {
            for (const row of rows.values()) {
                row.box.checked = isSelectable(row) && results.get(row.item.id)?.status === 'available';
            }
        } else {
            for (const row of rows.values()) {
                row.box.checked = isSelectable(row) && (!row.disabled || showDisabledBox.checked);
            }
        }
    }

    if (fromInitialLoad || justFinished || (prevRunning && !running())) {
        sortRows();
    }

    applyVisibilityAndSync();
}

function current(token) {
    return dialog?.open && token === generation;
}

function schedule(token, delay = 700) {
    clearTimeout(timer);
    if (current(token) && running()) {
        timer = setTimeout(() => void poll(token), delay);
    }
}

async function poll(token) {
    try {
        const data = await request('/job');
        if (!current(token)) return;
        showError();
        accept(data);
        schedule(token);
    } catch (error) {
        if (!current(token)) return;
        showError(error.message || '서버 상태를 확인하는 중 오류가 발생했어요.');
        schedule(token, 2000);
    }
}

async function loadPanel(restoreScroll = loaded ? listWrap.scrollTop : scrollPosition) {
    clearTimeout(timer);
    const token = ++generation;
    loaded = false;
    loadLockedIds();
    showError();
    applyVisibilityAndSync();

    try {
        const data = await request('/panel');
        if (!current(token)) return;
        if (!Array.isArray(data.items)) throw new Error('UI와 서버 플러그인 버전이 맞지 않아요. 두 곳을 모두 업데이트한 뒤 서버를 다시 시작해 주세요.');
        syncCatalog(data.items);
        loaded = true;
        accept(data, { fromInitialLoad: true });
        listWrap.scrollTop = restoreScroll;
        schedule(token);
    } catch (error) {
        if (!current(token)) return;
        showError(error.message || '서버에 연결할 수 없어요.');
        setText(statusText, '목록을 불러오지 못했어요.');
    }
}

async function start(ids, mode) {
    if (!loaded || !ids.length || running() || submitting) return;
    const token = generation;
    submitting = true;
    showError();
    applyVisibilityAndSync();
    try {
        const data = await request('/jobs', {
            method: 'POST',
            body: JSON.stringify({ ids, mode }),
        });
        if (!current(token)) return;
        accept(data);
    } catch (error) {
        if (!current(token)) return;
        showError(error.message || '작업을 시작하지 못했어요.');
    } finally {
        submitting = false;
        if (current(token)) {
            applyVisibilityAndSync();
            schedule(token);
        }
    }
}

async function cancelJob() {
    if (!running()) return;
    const token = generation;
    cancelBtn.disabled = true;
    try {
        const data = await request('/job/cancel', { method: 'POST', body: '{}' });
        if (!current(token)) return;
        accept(data);
        schedule(token, 400);
    } catch (error) {
        if (!current(token)) return;
        showError(error.message || '작업을 중지하지 못했어요.');
        applyVisibilityAndSync();
    }
}

function setFilter(next) {
    activeFilter = next;
    tabAll.classList.toggle('is-active', next === 'all');
    tabAvailable.classList.toggle('is-active', next === 'available');
    tabIssues.classList.toggle('is-active', next === 'issues');
    applyVisibilityAndSync();
}

function buildDialog() {
    dialog = document.createElement('dialog');
    dialog.id = 'stbu-panel';
    dialog.setAttribute('aria-labelledby', 'stbu-title');
    dialog.lang = 'ko';
    dialog.innerHTML = `
        <div class="stbu-frame">
            <header>
                <h2 id="stbu-title">확장 업데이트</h2>
                <button type="button" data-el="close" autofocus>닫기</button>
            </header>
            <div class="stbu-status">
                <span data-el="status" role="status"></span>
                <progress data-el="progress" aria-label="진행률" hidden></progress>
            </div>
            <div data-el="error" role="alert" hidden></div>
            <div class="stbu-toolbar">
                <input type="search" data-el="search" placeholder="확장 이름 검색…" aria-label="확장 이름 검색">
                <div class="stbu-tabs" role="tablist">
                    <button type="button" data-el="tab-all" class="is-active">전체</button>
                    <button type="button" data-el="tab-available">업뎃 가능</button>
                    <button type="button" data-el="tab-issues">보류·실패</button>
                </div>
            </div>
            <div class="stbu-select">
                <label><input type="checkbox" data-el="master"> 모두 선택</label>
                <div class="stbu-toggles">
                    <label data-el="show-disabled-wrap" hidden><input type="checkbox" data-el="show-disabled"> 비활성 포함 (<span data-el="show-disabled-count">0</span>)</label>
                    <label data-el="show-manual-wrap" hidden><input type="checkbox" data-el="show-manual"> 수동설치 (<span data-el="show-manual-count">0</span>)</label>
                </div>
            </div>
            <div class="stbu-list-wrap" data-el="list-wrap">
                <ul data-el="list" aria-label="설치된 확장"></ul>
                <div class="stbu-empty" data-el="empty" hidden></div>
            </div>
            <footer>
                <button type="button" data-el="check" class="stbu-primary">업데이트 확인</button>
                <button type="button" data-el="update" hidden>선택 업데이트</button>
                <button type="button" data-el="cancel" hidden>중지</button>
                <button type="button" data-el="retry" hidden></button>
                <button type="button" data-el="apply" hidden>새로고침으로 적용</button>
            </footer>
            <div class="stbu-info-overlay" data-el="info-overlay" hidden>
                <div class="stbu-info-card" role="dialog" aria-labelledby="stbu-info-title">
                    <div class="stbu-info-head">
                        <h3 id="stbu-info-title" data-el="info-title"></h3>
                        <button type="button" data-el="info-close">닫기</button>
                    </div>
                    <div class="stbu-info-error" data-el="info-error" role="alert" hidden></div>
                    <dl class="stbu-info-dl" data-el="info-body"></dl>
                    <div class="stbu-info-foot">
                        <div class="stbu-info-delete" data-el="info-delete-wrap" hidden>
                            <button type="button" class="stbu-danger" data-el="info-delete"><i class="fa-solid fa-trash-can"></i> 이 확장 삭제</button>
                            <div class="stbu-confirm-row" data-el="info-confirm-wrap" hidden>
                                <span>정말 삭제할까요?</span>
                                <button type="button" class="stbu-danger-solid" data-el="info-confirm">삭제 확인</button>
                                <button type="button" data-el="info-cancel">취소</button>
                            </div>
                        </div>
                        <small class="stbu-info-notice" data-el="info-notice" hidden></small>
                    </div>
                </div>
            </div>
        </div>`;

    const get = name => dialog.querySelector('[data-el="' + name + '"]');
    listWrap = get('list-wrap');
    list = get('list');
    emptyState = get('empty');
    searchInput = get('search');
    master = get('master');
    showDisabledBox = get('show-disabled');
    showManualBox = get('show-manual');
    showDisabledWrap = get('show-disabled-wrap');
    showManualWrap = get('show-manual-wrap');
    showDisabledCount = get('show-disabled-count');
    showManualCount = get('show-manual-count');
    tabAll = get('tab-all');
    tabAvailable = get('tab-available');
    tabIssues = get('tab-issues');
    checkBtn = get('check');
    updateBtn = get('update');
    cancelBtn = get('cancel');
    retryBtn = get('retry');
    applyBtn = get('apply');
    statusText = get('status');
    progress = get('progress');
    errorText = get('error');
    infoOverlay = get('info-overlay');
    infoTitle = get('info-title');
    infoBody = get('info-body');
    infoError = get('info-error');
    infoDeleteWrap = get('info-delete-wrap');
    infoDeleteBtn = get('info-delete');
    infoConfirmWrap = get('info-confirm-wrap');
    infoConfirmBtn = get('info-confirm');
    infoCancelBtn = get('info-cancel');
    infoNotice = get('info-notice');

    function closePanel() {
        closeInfoPanel();
        if (loaded) scrollPosition = listWrap.scrollTop;
        dialog.close();
    }

    get('close').addEventListener('click', closePanel);
    get('info-close').addEventListener('click', closeInfoPanel);
    infoOverlay.addEventListener('click', event => {
        if (event.target === infoOverlay && !deleting) closeInfoPanel();
    });

    infoDeleteBtn.addEventListener('click', () => {
        if (running() || deleting) return;
        infoDeleteBtn.hidden = true;
        infoConfirmWrap.hidden = false;
        setText(infoConfirmBtn, '삭제 확인');
    });
    infoCancelBtn.addEventListener('click', resetDeleteConfirm);
    infoConfirmBtn.addEventListener('click', () => void confirmDeleteActive());

    dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (!infoOverlay.hidden) {
            if (!deleting) closeInfoPanel();
            return;
        }
        closePanel();
    });
    dialog.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (!infoOverlay.hidden) {
                if (!deleting) closeInfoPanel();
                return;
            }
            closePanel();
        }
    });
    dialog.addEventListener('close', () => {
        if (dialog.open) return;
        closeInfoPanel();
        toggledInSession.clear();
        generation++;
        clearTimeout(timer);
    });

    searchInput.addEventListener('input', applyVisibilityAndSync);
    tabAll.addEventListener('click', () => setFilter('all'));
    tabAvailable.addEventListener('click', () => setFilter('available'));
    tabIssues.addEventListener('click', () => setFilter('issues'));

    showDisabledBox.addEventListener('change', applyVisibilityAndSync);
    showManualBox.addEventListener('change', applyVisibilityAndSync);

    master.addEventListener('change', () => {
        for (const row of rows.values()) {
            if (isRowVisible(row) && isSelectable(row)) row.box.checked = master.checked;
        }
        applyVisibilityAndSync();
    });

    checkBtn.addEventListener('click', () => {
        const hasStage2 = getAvailableRows().length > 0;
        const ids = hasStage2
            ? getCheckTargetIds()
            : [...rows.values()]
                .filter(row => isSelectable(row) && row.box.checked && (!row.disabled || showDisabledBox.checked))
                .map(row => row.item.id);
        void start(ids, 'check');
    });

    updateBtn.addEventListener('click', () => {
        const ids = getAvailableRows().filter(row => row.box.checked).map(row => row.item.id);
        void start(ids, 'update');
    });

    cancelBtn.addEventListener('click', () => void cancelJob());
    retryBtn.addEventListener('click', () => {
        const ids = getRetryIds();
        const allUpdateFailures = ids.length > 0 && ids.every(id => results.get(id)?.mode === 'update');
        void start(ids, allUpdateFailures ? 'update' : 'check');
    });
    applyBtn.addEventListener('click', async () => {
        if (!needsReload || running()) return;
        applyBtn.disabled = true;
        const ctx = getContext();
        if (typeof ctx?.saveSettings === 'function') {
            setText(applyBtn, '저장 중…');
            try { await ctx.saveSettings(); } catch { /* reload anyway */ }
        } else if (settingsSavedAt) {
            const wait = 1300 - (Date.now() - settingsSavedAt);
            if (wait > 0) {
                setText(applyBtn, '저장 중…');
                await new Promise(resolve => setTimeout(resolve, wait));
            }
        }
        window.location.reload();
    });

    document.body.append(dialog);
}

function findHeaderAnchor() {
    const root = document.querySelector('#rm_extensions_block')
        || document.querySelector('#extensions_settings')?.closest('.drawer-content')
        || document;
    const direct = root.querySelector('#manage_third_party_extensions, #third_party_extension_button');
    if (direct) return direct;

    const byI18n = root.querySelector('[data-i18n="Manage extensions"], [data-i18n="Install extension"]');
    if (byI18n) return byI18n.closest('.menu_button') || byI18n;

    for (const btn of root.querySelectorAll('.menu_button')) {
        if (btn.querySelector('.fa-cubes, .fa-cloud-arrow-down')) return btn;
    }
    return null;
}

function mount(attempt = 0) {
    const anchor = findHeaderAnchor();
    const settings = document.querySelector('#extensions_settings') || document.querySelector('#extensions_settings2');
    if (!anchor && !settings) {
        if (attempt < 30) setTimeout(() => mount(attempt + 1), 300);
        return;
    }
    if (document.querySelector('.stbu-launch')) return;

    const button = document.createElement('div');
    button.className = 'menu_button menu_button_icon stbu-launch';
    button.setAttribute('role', 'button');
    button.tabIndex = 0;
    button.title = '설치된 확장의 업데이트를 확인하고 선택한 항목만 일괄 업데이트합니다.';
    button.innerHTML = '<i class="fa-solid fa-arrows-rotate"></i><span>확장 업데이트</span>';

    const open = event => {
        event.preventDefault();
        event.stopPropagation();
        if (!dialog) buildDialog();
        if (!dialog.open) {
            dialog.showModal();
            void loadPanel(scrollPosition);
        }
    };
    button.addEventListener('click', open);
    button.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') open(event);
    });

    if (anchor) anchor.insertAdjacentElement('beforebegin', button);
    else settings.prepend(button);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mount(), { once: true });
else mount();
