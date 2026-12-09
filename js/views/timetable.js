// 시간표: 보기(요일별/선생님별/주간) + 편집(관리자: 전체 / 선생님: 본인 칸만) + 예비 시간표(관리자 전용 초안 → 확정)
import { api } from '../api.js?v=202612100135';
import {
  state, reload, isAdmin, slots, slotById, teacherById, studentById, activeStudents, gridTeachers,
  versionFor, nextVersionAfter, cellOf, setCell, itemLabel, isStudentItem, placementsOf, placementText, DAYS,
} from '../store.js?v=202612100135';
import { esc, $, $$, today, weekday, DAY_NAMES, fmtDate, fmtDateTime, toast, guard, modal, formModal, confirmBox, addDays } from '../util.js?v=202612100135';
import { printTimetable } from '../print.js?v=202612100135';
import { exportTimetableXlsx } from '../excel.js?v=202612100135';
import { studentLink } from '../studentcard.js?v=202612100135';

const pref = (k, d) => { try { return localStorage.getItem('tt_' + k) ?? d; } catch { return d; } };
const setPref = (k, v) => { try { localStorage.setItem('tt_' + k, v); } catch {} };

let root, versionId, mode, day, teacherSel, search = '', editing = false, work = null, changes = [];
// 예비 시간표: 관리자만 보는 초안 (서버 timetable_drafts). draftMode 이면 화면의 "버전" 자리에 초안이 들어감
let draftMode = false, drafts = [], draftId = null;
// 교시(시간): 편집 중이면 workSlots, 예비 시간표면 그 예비 시간표 전용 시간(settings.draft_slots[id]), 아니면 학원 공통 교시
let workSlots = null;
let dragCtrl = false; // 이름을 끌기 시작할 때 Ctrl 을 눌렀는지
const draftSlots = (id) => state.settings.draft_slots?.[id] || null;
const baseSlots = () => (draftMode && draftSlots(draftId)) || slots();
const curSlots = () => (editing && workSlots) || baseSlots();
const curSlotById = (id) => curSlots().find((s) => s.id === id);
const slotsChanged = () => !!workSlots && JSON.stringify(workSlots) !== JSON.stringify(baseSlots());

export async function render(el) {
  root = el;
  const v = versionFor(today());
  versionId = v?.id ?? null;
  const wd = weekday(today());
  day = DAYS.includes(wd) ? wd : 1;
  mode = pref('mode', matchMedia('(max-width: 900px)').matches ? 'day' : 'week');
  teacherSel = Number(pref('teacher', state.user.teacher_id || state.teachers[0]?.id || 0));
  editing = false; work = null; workSlots = null; changes = []; draftMode = false;
  draw();
}

export async function leave() {
  if (editing && changes.length) {
    const ok = await confirmBox('저장하지 않은 시간표 변경이 있습니다. 나갈까요?', { ok: '나가기', danger: true });
    if (!ok) return false;
  }
  window.__dirty = false;
  return true;
}

const draftRow = () => drafts.find((d) => d.id === draftId) || null;
// 초안을 버전처럼 다루기 위한 모양 (적용일은 표시용으로 오늘)
const draftView = () => { const d = draftRow(); return d ? { ...d, effective_from: today(), isDraft: true } : null; };
const version = () => (draftMode ? draftView() : state.versions.find((v) => v.id === versionId) || null);
const baseGrid = () => versionFor(today())?.grid || {};
const canEditTimetable = () => isAdmin() || !!state.user.teacher_id;
const canEdit = (tid) => isAdmin() || state.user.teacher_id === Number(tid);
const grid = () => (editing ? work.grid : version()?.grid) || {};

function setDirty() {
  window.__dirty = editing && changes.length > 0;
  const bar = $('#tt-savebar');
  if (bar) {
    bar.hidden = !changes.length;
    $('#tt-changes').textContent = `변경 ${changes.length}건`;
  }
}

function versionRange(v) {
  const nx = nextVersionAfter(v);
  return `${fmtDate(v.effective_from)} ~ ${nx ? fmtDate(addDays(nx.effective_from, -1)) : '현재'}`;
}

function draw() {
  const v = version();
  const cur = versionFor(today());
  const chk = draftMode && v ? draftChecks(grid()) : null;
  dupSet = chk?.dupKeys || null;
  root.innerHTML = `
    <div class="toolbar no-print">
      <div class="tb-group">
        ${draftMode ? `<select id="tt-draft" aria-label="예비 시간표" ${editing ? 'disabled' : ''}>
            ${drafts.map((d) => `<option value="${d.id}" ${d.id === draftId ? 'selected' : ''}>${esc(d.title || '예비 시간표')}${d.confirmed_from ? ` (확정 ${d.confirmed_from.slice(5)})` : ''}</option>`).join('') || '<option>예비 시간표 없음</option>'}
          </select>
          ${!editing ? `<button class="btn btn-sm" id="tt-draft-new">+ 새 예비 시간표</button>
            ${v ? '<button class="btn btn-sm" id="tt-draft-rename">이름 변경</button><button class="btn btn-sm btn-danger" id="tt-draft-del">삭제</button>' : ''}` : ''}
        ` : `<select id="tt-version" aria-label="시간표 버전" ${editing ? 'disabled' : ''}>
          ${[...state.versions].reverse().map((x) => `<option value="${x.id}" ${x.id === versionId ? 'selected' : ''}>
            ${x.effective_from}${x === cur ? ' (현재)' : x.effective_from > today() ? ' (예정)' : ''} ${esc(x.title || '')}</option>`).join('')}
          ${state.versions.length ? '' : '<option>시간표 없음</option>'}
        </select>`}
        <div class="seg" role="tablist">
          ${[['day', '요일별'], ['teacher', '선생님별'], ['week', '주간 전체']].map(([k, l]) =>
            `<button role="tab" data-mode="${k}" class="${mode === k ? 'on' : ''}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="tb-group">
        <input type="search" id="tt-search" placeholder="학생 이름 검색" value="${esc(search)}" list="dl-students">
        <button class="btn" id="tt-print">인쇄</button>
        ${isAdmin() ? `<button class="btn" id="tt-xlsx">엑셀</button>` : ''}
        ${isAdmin() && !editing ? `<div class="seg tt-modes" role="tablist" aria-label="시간표 종류">
          <button role="tab" data-ttmode="current" class="${draftMode ? '' : 'on'}">현재 시간표</button>
          <button role="tab" data-ttmode="draft" class="${draftMode ? 'on' : ''}">예비 시간표</button></div>` : ''}
        ${canEditTimetable() ? (editing
          ? '<button class="btn btn-primary" id="tt-edit-done">편집 종료</button>'
          : `<button class="btn btn-primary" id="tt-edit" ${v ? '' : 'disabled'}>${isAdmin() ? '편집' : '내 수업 편집'}</button>`) : ''}
        ${isAdmin() && !editing && !draftMode ? '<button class="btn" id="tt-versions">버전 관리</button>' : ''}
        ${draftMode && !editing && v ? '<button class="btn btn-danger" id="tt-draft-confirm">예비 시간표 확정</button>' : ''}
      </div>
    </div>
    ${draftMode ? draftInfoHtml(v) + (chk ? draftCheckHtml(chk) : '') : ''}
    ${v && !draftMode ? `<p class="subtle no-print">적용 기간: <b>${versionRange(v)}</b>${v.updated_by ? ` · 수정 ${fmtDateTime(v.updated_at)} ${esc(v.updated_by)}` : ''}</p>` : ''}
    ${editing ? `<div class="edit-hint no-print">
        <b>편집 모드</b> — ${isAdmin() ? '칸을 눌러' : '<b>본인 담당 칸</b>(진한 색)을 눌러'} 학생을 추가/삭제하세요.
        PC에서는 이름을 끌면 <b>그 학생만</b>, <b>Ctrl</b>을 누른 채 끌면 <b>칸 전체 인원이 복사</b>됩니다 (원래 칸은 그대로).
        ${isAdmin() ? '<button class="btn btn-sm" id="tt-place">학생별 배치</button>' : ''}</div>` : ''}
    ${mode === 'day' ? `<div class="daytabs no-print">${DAYS.map((d) =>
      `<button data-day="${d}" class="${d === day ? 'on' : ''}">${DAY_NAMES[d]}</button>`).join('')}</div>` : ''}
    ${mode === 'teacher' ? `<div class="daytabs no-print">${gridTeachers(v).map((t) =>
      `<button data-teacher="${t.id}" class="${t.id === teacherSel ? 'on' : ''}" style="--tc:${esc(t.color)}">${esc(t.name)}</button>`).join('')}</div>` : ''}
    <div id="tt-found" class="found no-print"></div>
    <div class="grid-wrap">${v ? gridHtml() : draftMode ? '<div class="empty">예비 시간표가 없습니다.<br><button class="btn btn-primary" id="tt-draft-new2">현재 시간표로 예비 시간표 만들기</button></div>' : emptyHtml()}</div>
    ${v?.memo ? `<p class="memo pre">${esc(v.memo)}</p>` : ''}
    <div class="savebar no-print" id="tt-savebar" hidden>
      <span id="tt-changes"></span>
      <button class="btn" id="tt-cancel">변경 취소</button>
      ${isAdmin() && !draftMode ? '<button class="btn" id="tt-save-new">새 적용일로 저장</button>' : ''}
      <button class="btn btn-primary" id="tt-save">${draftMode ? '예비 시간표에 저장' : '이 버전에 저장'}</button>
    </div>
    <datalist id="dl-students">${activeStudents().map((s) => `<option value="${esc(s.name)}">`).join('')}</datalist>`;
  bind();
  setDirty();
  showFound();
}

function emptyHtml() {
  return `<div class="empty">등록된 시간표가 없습니다.${isAdmin() ? '<br><button class="btn btn-primary" id="tt-create">새 시간표 만들기</button>' : ''}</div>`;
}

function chip(it, ctx) {
  const s = isStudentItem(it) ? studentById(it) : null;
  const cls = ['chip'];
  if (!isStudentItem(it)) cls.push('chip-label');
  if (s && s.status !== 'active') cls.push('chip-out');
  if (search && itemLabel(it).includes(search)) cls.push('chip-hit');
  const dup = !!(dupSet && s && ctx && dupSet.has(ctx.split('|').slice(0, 2).join('|') + '|' + it));
  if (dup) cls.push('chip-dup');
  const drag = editing && ctx && canEdit(ctx.split('|')[2]) ? `draggable="true" data-drag="${ctx}"` : '';
  return `<span class="${cls.join(' ')}" ${drag} title="${dup ? '중복 — 같은 시간에 다른 칸에도 있음' : s?.grade ? esc(s.grade) : ''}">${esc(itemLabel(it))}${dup ? '<sup class="dup-mark">*</sup>' : ''}</span>`;
}

// 예비 시간표 점검: 누락(현재 시간표엔 있는데 예비엔 어디에도 없는 재원생) / 중복(같은 요일·교시에 두 칸 이상)
let dupSet = null;
function draftChecks(g) {
  const base = baseGrid();
  const inDraft = new Set(), inBase = new Set(), dups = [], dupKeys = new Set();
  for (const d of DAYS) for (const s of curSlots()) {
    const seen = new Map();
    for (const [tid, c] of Object.entries(g[d]?.[s.id] || {})) {
      for (const it of c.items || []) {
        if (!isStudentItem(it)) continue;
        inDraft.add(it);
        seen.set(it, [...(seen.get(it) || []), Number(tid)]);
      }
    }
    for (const [it, ts] of seen) if (ts.length > 1) { dups.push({ d, s, it, ts }); dupKeys.add(`${d}|${s.id}|${it}`); }
    for (const c of Object.values(base[d]?.[s.id] || {})) for (const it of c.items || []) if (isStudentItem(it)) inBase.add(it);
  }
  const missing = [...inBase].filter((it) => !inDraft.has(it) && studentById(it)?.status === 'active')
    .sort((a, b) => itemLabel(a).localeCompare(itemLabel(b), 'ko'));
  return { dups, dupKeys, missing };
}

function draftCheckHtml({ dups, missing }) {
  if (!dups.length && !missing.length) return '<div class="draft-check ok no-print">누락·중복 없음</div>';
  return `<div class="draft-check no-print">
    ${missing.length ? `<div><span class="badge badge-miss">누락 ${missing.length}명</span>
      <span class="subtle">현재 시간표에는 있는데 예비 시간표에 없음</span>
      <div class="chk-list">${missing.map((it) => `<span class="chk-item">${esc(itemLabel(it))}</span>`).join('')}</div></div>` : ''}
    ${dups.length ? `<div><span class="badge badge-dup">겹침(중복) ${dups.length}건</span>
      <span class="subtle">같은 시간에 두 반 이상 겹침 · 시간표에서 이름 옆 <b class="dup-mark">*</b> 표시 (예비 시간표에서는 그대로 저장됨)</span>
      <div class="chk-list">${dups.map(({ d, s, it, ts }) => `<span class="chk-item">${DAY_NAMES[d]} ${esc(s.label)} <b>${esc(itemLabel(it))}</b>
        (${ts.map((t) => esc(teacherById(t)?.name || t)).join('·')})</span>`).join('')}</div></div>` : ''}
  </div>`;
}

function cellHtml(d, slotId, t, dayStart = false) {
  const c = cellOf(grid(), d, slotId, t.id);
  const ctx = (i) => `${d}|${slotId}|${t.id}|${i}`;
  const mine = state.user.teacher_id === t.id;
  const ed = editing && canEdit(t.id);
  const diff = draftMode && cellKey(c) !== cellKey(cellOf(baseGrid(), d, slotId, t.id));
  return `<td class="cell ${ed ? 'editable' : ''} ${editing && !ed ? 'locked' : ''} ${mine ? 'mine' : ''} ${dayStart ? 'day-start' : ''} ${diff ? 'cell-diff' : ''}" style="--tc:${esc(t.color)}"
      data-cell="${d}|${slotId}|${t.id}" ${ed ? 'tabindex="0"' : ''} ${ed && c.items.length ? 'draggable="true" title="칸을 끌면 전체 인원 이동 (Ctrl: 복사)"' : ''}>
    ${c.note ? `<div class="cell-note">${esc(c.note)}</div>` : ''}
    <div class="chips">${c.items.map((it, i) => chip(it, ctx(i))).join('')}</div>
    ${ed ? `<span class="cell-count">${c.items.length || '+'}</span>` : ''}
  </td>`;
}

const cellKey = (c) => JSON.stringify([c.items, c.note || '']);

function draftInfoHtml(v) {
  if (!v) return `<div class="draft-info no-print"><b>예비 시간표</b> — 현재 시간표를 복사해 미리 바꿔 볼 수 있습니다. <b>선생님들에게는 보이지 않습니다.</b></div>`;
  const n = diffGrids(baseGrid(), (editing ? work : v).grid).length;
  const base = state.versions.find((x) => x.id === v.base_version_id);
  return `<div class="draft-info no-print">
    <b>예비 시간표</b> · 선생님들에게는 보이지 않음 · 기준: ${base ? `${esc(base.effective_from)} 시간표` : '현재 시간표'}
    · <span class="${n ? 'diff-count' : ''}">현재 시간표와 다른 칸 <b>${n}</b>개</span>
    · 수정 ${fmtDateTime(v.updated_at)} ${esc(v.updated_by)}
    ${v.confirmed_from ? ` · <span class="badge badge-ok">확정됨: ${esc(v.confirmed_from)}부터 적용</span>` : ''}
  </div>`;
}

function slotTh(s) {
  const ed = editing && isAdmin();
  return `<th class="slot-th ${ed ? 'slot-edit' : ''}" ${ed ? `data-slot="${esc(s.id)}" tabindex="0" title="눌러서 시간 수정"` : ''}><b>${esc(s.label)}</b>${s.time ? `<small>${esc(s.time)}</small>` : ''}${ed ? '<span class="slot-pen">✎ 시간</span>' : ''}</th>`;
}

function gridHtml() {
  const ts = gridTeachers(version());
  if (mode === 'day') {
    return `<table class="tt tt-day"><thead><tr><th class="slot-th">교시</th>${ts.map((t) =>
      `<th class="t-th" style="--tc:${esc(t.color)}">${esc(t.name)}<small>${esc(t.subject)}</small></th>`).join('')}</tr></thead>
      <tbody>${curSlots().map((s) => `<tr>${slotTh(s)}${ts.map((t) => cellHtml(day, s.id, t)).join('')}</tr>`).join('')}</tbody></table>`;
  }
  if (mode === 'teacher') {
    const t = teacherById(teacherSel) || ts[0];
    if (!t) return '<div class="empty">선생님이 없습니다.</div>';
    return `<table class="tt tt-teacher"><thead><tr><th class="slot-th">교시</th>${DAYS.map((d) =>
      `<th class="t-th" style="--tc:${esc(t.color)}">${DAY_NAMES[d]}</th>`).join('')}</tr></thead>
      <tbody>${curSlots().map((s) => `<tr>${slotTh(s)}${DAYS.map((d) => cellHtml(d, s.id, t)).join('')}</tr>`).join('')}</tbody></table>`;
  }
  return `<table class="tt tt-week"><thead>
      <tr><th class="slot-th" rowspan="2">교시</th>${DAYS.map((d) => `<th class="day-th" colspan="${ts.length}">${DAY_NAMES[d]}</th>`).join('')}</tr>
      <tr>${DAYS.map(() => ts.map((t, i) => `<th class="t-th ${i === 0 ? 'day-start' : ''}" style="--tc:${esc(t.color)}">${esc(t.name.replace(/쌤$/, ''))}</th>`).join('')).join('')}</tr>
    </thead><tbody>${curSlots().map((s) => `<tr>${slotTh(s)}${DAYS.map((d) => ts.map((t, i) => cellHtml(d, s.id, t, i === 0)).join('')).join('')}</tr>`).join('')}</tbody></table>`;
}

function showFound() {
  const box = $('#tt-found');
  if (!box) return;
  if (!search) { box.innerHTML = ''; return; }
  const matches = state.students.filter((s) => s.name.includes(search));
  if (!matches.length) { box.innerHTML = `<span class="subtle">"${esc(search)}" 학생 없음</span>`; return; }
  const v = editing ? work : version();
  box.innerHTML = matches.slice(0, 6).map((s) => {
    const ps = placementsOf(v, s.id);
    return `<div><b>${studentLink(s.id)}</b>${s.status !== 'active' ? ' <span class="badge badge-err">퇴원</span>' : ''}
      <span class="subtle">주 ${ps.length}회</span> ${ps.map((p) => `<span class="pill">${esc(placementText(p))}</span>`).join(' ') || '<span class="subtle">배정 없음</span>'}</div>`;
  }).join('');
}

function bind() {
  root.querySelector('#tt-version')?.addEventListener('change', (e) => { versionId = Number(e.target.value); draw(); });
  root.querySelector('#tt-draft')?.addEventListener('change', (e) => { draftId = Number(e.target.value); draw(); });
  root.querySelectorAll('[data-ttmode]').forEach((b) => b.addEventListener('click', () => switchMode(b.dataset.ttmode === 'draft')));
  root.querySelector('#tt-draft-new')?.addEventListener('click', newDraft);
  root.querySelector('#tt-draft-new2')?.addEventListener('click', newDraft);
  root.querySelector('#tt-draft-rename')?.addEventListener('click', renameDraft);
  root.querySelector('#tt-draft-del')?.addEventListener('click', deleteDraft);
  root.querySelector('#tt-draft-confirm')?.addEventListener('click', confirmDraft);
  root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode; setPref('mode', mode); draw(); }));
  root.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => { day = Number(b.dataset.day); draw(); }));
  root.querySelectorAll('[data-teacher]').forEach((b) => b.addEventListener('click', () => { teacherSel = Number(b.dataset.teacher); setPref('teacher', teacherSel); draw(); }));
  const sInput = root.querySelector('#tt-search');
  sInput?.addEventListener('input', () => {
    search = sInput.value.trim();
    $$('.chip', root).forEach((c) => c.classList.toggle('chip-hit', !!search && c.textContent.includes(search)));
    showFound();
  });
  root.querySelector('#tt-print')?.addEventListener('click', printDialog);
  root.querySelector('#tt-xlsx')?.addEventListener('click', () => guard(() => exportTimetableXlsx(version())));
  root.querySelector('#tt-edit')?.addEventListener('click', startEdit);
  root.querySelector('#tt-edit-done')?.addEventListener('click', endEdit);
  root.querySelector('#tt-versions')?.addEventListener('click', manageVersions);
  root.querySelector('#tt-create')?.addEventListener('click', createFirst);
  root.querySelector('#tt-place')?.addEventListener('click', () => placeStudent());
  root.querySelector('#tt-save')?.addEventListener('click', saveHere);
  root.querySelector('#tt-save-new')?.addEventListener('click', saveNew);
  root.querySelector('#tt-cancel')?.addEventListener('click', async () => {
    if (await confirmBox(`변경 ${changes.length}건을 모두 취소할까요?`)) { startEdit(); }
  });
  if (!editing) return;

  const wrap = root.querySelector('.grid-wrap');
  wrap.addEventListener('click', (e) => {
    const th = e.target.closest('th[data-slot]');
    if (th) return editSlot(th.dataset.slot);
    const td = e.target.closest('td[data-cell]');
    if (td && canEdit(td.dataset.cell.split('|')[2])) editCell(...td.dataset.cell.split('|'));
  });
  wrap.addEventListener('keydown', (e) => {
    const td = e.target.closest('td[data-cell]');
    if (td && canEdit(td.dataset.cell.split('|')[2]) && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); editCell(...td.dataset.cell.split('|')); }
  });
  // 드래그 앤 드롭 (PC)
  wrap.addEventListener('dragstart', (e) => {
    const c = e.target.closest('[data-drag]');
    if (!c) {
      const cell = e.target.closest?.('td[data-cell][draggable="true"]');
      if (!cell) return;
      dragCtrl = e.ctrlKey;
      e.dataTransfer.setData('text/plain', 'cell|' + cell.dataset.cell);
      e.dataTransfer.effectAllowed = 'copyMove';
      cell.classList.add('dragging');
      return;
    }
    dragCtrl = e.ctrlKey;
    e.dataTransfer.setData('text/plain', c.dataset.drag);
    e.dataTransfer.effectAllowed = 'copyMove';
    c.classList.add('dragging');
  });
  wrap.addEventListener('dragend', (e) => e.target.classList?.remove('dragging'));
  wrap.addEventListener('dragover', (e) => {
    const td = e.target.closest('td[data-cell]');
    if (!td || !canEdit(td.dataset.cell.split('|')[2])) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.ctrlKey || e.altKey ? 'copy' : 'move';
    $$('.drop-over', wrap).forEach((x) => x !== td && x.classList.remove('drop-over'));
    td.classList.add('drop-over');
  });
  wrap.addEventListener('dragleave', (e) => e.target.closest?.('td')?.classList.remove('drop-over'));
  wrap.addEventListener('drop', (e) => {
    const td = e.target.closest('td[data-cell]');
    if (!td) return;
    e.preventDefault();
    td.classList.remove('drop-over');
    const payload = e.dataTransfer.getData('text/plain');
    const ctrl = e.ctrlKey || dragCtrl;
    if (payload.startsWith('cell|')) return dropCell(payload.slice(5).split('|'), td.dataset.cell.split('|'), ctrl || e.altKey);
    const [d0, s0, t0, i0] = payload.split('|');
    // Ctrl 누르고 끌면 그 칸 전체 인원을 복사 (원래 칸은 그대로) / 이름만 끌면 한 명만 이동
    if (ctrl) return dropCell([d0, s0, t0], td.dataset.cell.split('|'), true);
    const [d1, s1, t1] = td.dataset.cell.split('|');
    if (d0 === d1 && s0 === s1 && t0 === t1) return;
    if (!canEdit(t0) || !canEdit(t1)) return toast('본인 담당 칸만 수정할 수 있습니다.', 'warn');
    const from = cellOf(work.grid, d0, s0, t0);
    const it = from.items[Number(i0)];
    if (it === undefined) return;
    const to = cellOf(work.grid, d1, s1, t1);
    if (to.items.includes(it)) return toast('이미 그 칸에 있습니다.', 'warn');
    const copy = e.altKey;
    if (!copy) setCell(work.grid, d0, s0, t0, { ...from, items: from.items.filter((_, i) => i !== Number(i0)) });
    setCell(work.grid, d1, s1, t1, { ...to, items: [...to.items, it] });
    changes.push(`${itemLabel(it)}: ${place(d0, s0, t0)} → ${place(d1, s1, t1)}${copy ? ' (복사)' : ''}`);
    redrawGrid();
  });
}

// 칸 전체(학생·메모 항목)를 다른 칸으로 — 확인 후 적용
async function dropCell([d0, s0, t0], [d1, s1, t1], copy) {
  if (d0 === d1 && s0 === s1 && t0 === t1) return;
  if (!canEdit(t0) || !canEdit(t1)) return toast('본인 담당 칸만 수정할 수 있습니다.', 'warn');
  const src = cellOf(work.grid, d0, s0, t0);
  if (!src.items.length) return;
  const to = cellOf(work.grid, d1, s1, t1);
  const ok = await confirmBox(`${place(d0, s0, t0)} 칸의 ${src.items.length}개(학생·메모)를\n${place(d1, s1, t1)} 칸으로 ${copy ? '복사할' : '옮길'}까요?${copy ? '\n(원래 칸은 그대로 남습니다)' : ''}`
    + (to.items.length ? `\n(그 칸에 이미 ${to.items.length}개가 있어 뒤에 덧붙입니다)` : ''), { ok: copy ? '복사' : '옮기기' });
  if (!ok) return;
  moveCell([d0, s0, t0], [d1, s1, t1], src, copy);
  redrawGrid();
}

function moveCell([d0, s0, t0], [d1, s1, t1], src, copy = false) {
  const to = cellOf(work.grid, d1, s1, t1);
  const items = [...to.items];
  let n = 0;
  for (const it of src.items) if (!items.includes(it)) { items.push(it); n++; }
  setCell(work.grid, d1, s1, t1, { ...to, note: to.note || src.note || '', items });
  if (!copy) setCell(work.grid, d0, s0, t0, { ...src, items: [] });
  changes.push(`${place(d0, s0, t0)} → ${place(d1, s1, t1)}: ${n}개 ${copy ? '복사' : '이동'}`);
}

// 교시 이름·시작/종료 시간 수정 (예비 시간표: 그 예비 시간표에만 / 현재 시간표: 저장할 때 학원 교시 설정에 반영)
async function editSlot(id) {
  const s = workSlots.find((x) => x.id === id);
  if (!s) return;
  const [first, ...rest] = (s.time || '').split('/').map((x) => x.trim());
  const [start = '', end = ''] = (first || '').split('~').map((x) => x.trim());
  const f = await formModal(`교시 시간 수정 · ${s.label}`, [
    { name: 'label', label: '표시 이름', value: s.label, required: true, placeholder: '예: 2:50' },
    { name: 'start', label: '시작 시간', value: start, placeholder: '예: 2:50' },
    { name: 'end', label: '종료 시간', value: end, placeholder: '예: 3:40' },
    { name: 'extra', label: '추가 시간 (선택)', value: rest.join(' / '), placeholder: '예: 4:50~5:40 (다른 반 시간)' },
  ], { ok: '적용', extra: `<p class="subtle small">${draftMode ? '이 예비 시간표에만 적용됩니다. 확정할 때 학원 교시 시간으로 바꿀지 고를 수 있습니다.' : '저장하면 학원 교시 시간이 바뀌어 모든 시간표·업무일지 표시에 적용됩니다.'}</p>` });
  if (!f) return;
  const time = [f.start && f.end ? `${f.start}~${f.end}` : f.start || f.end, f.extra].filter(Boolean).join(' / ');
  if (f.label === s.label && time === (s.time || '')) return;
  changes.push(`교시 ${s.label}(${s.time || ''}) → ${f.label}(${time})`);
  Object.assign(s, { label: f.label.trim(), time });
  redrawGrid();
}

const place = (d, s, t) => `${DAY_NAMES[d]} ${curSlotById(s)?.label || s} ${teacherById(t)?.name || ''}`;

function redrawGrid() {
  // 편집할 때마다 겹침(중복) 다시 계산 — 과목과 상관없이 같은 요일·교시에 두 칸 이상이면 표시
  if (draftMode && version()) {
    const chk = draftChecks(grid());
    dupSet = chk.dupKeys;
    const box = root.querySelector('.draft-check');
    if (box) box.outerHTML = draftCheckHtml(chk);
  }
  root.querySelector('.grid-wrap').innerHTML = gridHtml();
  setDirty();
  showFound();
}

function startEdit() {
  if (!isAdmin() && mode === 'week') { mode = 'teacher'; teacherSel = state.user.teacher_id; }
  work = structuredClone(version());
  workSlots = structuredClone(baseSlots());
  changes = [];
  editing = true;
  draw();
}

async function endEdit() {
  if (changes.length && !(await confirmBox('저장하지 않은 변경이 있습니다. 버리고 편집을 끝낼까요?', { ok: '버리기', danger: true }))) return;
  editing = false; work = null; workSlots = null; changes = [];
  window.__dirty = false;
  draw();
}

// ---------- 칸 편집 ----------
async function editCell(d, slotId, tid) {
  d = Number(d);
  const t = teacherById(tid);
  const c = structuredClone(cellOf(work.grid, d, slotId, tid));
  const before = [...c.items];
  const res = await modal({
    title: `${DAY_NAMES[d]}요일 ${curSlotById(slotId)?.label} · ${t?.name}`,
    body: `
      <div class="ce-top"><span class="subtle small" id="ce-count"></span>
        <button type="button" class="btn btn-sm btn-danger" id="ce-clear">전체 삭제</button></div>
      <ul class="edit-list" id="ce-list"></ul>
      <form class="add-row" id="ce-add">
        <input id="ce-name" list="dl-ce" placeholder="학생 이름 또는 메모(예: 관리보충)" autocomplete="off">
        <button class="btn btn-primary" type="submit">추가</button>
      </form>
      <datalist id="dl-ce">${activeStudents().map((s) => `<option value="${esc(s.name)}">${esc(s.grade)}</option>`).join('')}
        <option value="관리보충"><option value="아이들"><option value="수학테스트"></datalist>
      <div class="field"><label for="ce-note">칸 메모 (시간 변경, 휴식 등)</label><input id="ce-note" value="${esc(c.note)}"></div>
      <fieldset class="copy-days"><legend>같은 교시·선생님의 다른 요일에도 똑같이 적용</legend>
        ${DAYS.filter((x) => x !== d).map((x) => `<label class="check"><input type="checkbox" value="${x}"> ${DAY_NAMES[x]}</label>`).join('')}
      </fieldset>`,
    foot: '<button class="btn" data-close>취소</button><button class="btn btn-primary" id="ce-ok">적용</button>',
    onMount: (el, close) => {
      if (isAdmin()) {
        const h = el.querySelector('.modal-head h2');
        const ts = gridTeachers(work).filter((x) => canEdit(x.id));
        h.innerHTML = `${esc(DAY_NAMES[d])}요일 ${esc(curSlotById(slotId)?.label || '')} ·
          <select id="ce-teacher" class="ce-teacher" aria-label="선생님 (바꾸면 그 선생님 칸으로 옮김)">${ts.map((x) =>
            `<option value="${x.id}" ${x.id === Number(tid) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
        h.querySelector('#ce-teacher').addEventListener('change', (e) => {
          c.note = el.querySelector('#ce-note').value.trim();
          close({ moveTo: Number(e.target.value) });
        });
      }
      const list = el.querySelector('#ce-list');
      const paint = () => {
        list.innerHTML = c.items.length ? c.items.map((it, i) => `
          <li><span class="${isStudentItem(it) ? '' : 'subtle'}">${i + 1}. ${esc(itemLabel(it))}
            ${isStudentItem(it) && studentById(it)?.grade ? `<small class="subtle">${esc(studentById(it).grade)}</small>` : ''}</span>
            <span class="row-actions">
              <button class="icon-btn" data-up="${i}" aria-label="위로" ${i === 0 ? 'disabled' : ''}>↑</button>
              <button class="icon-btn" data-down="${i}" aria-label="아래로" ${i === c.items.length - 1 ? 'disabled' : ''}>↓</button>
              <button class="icon-btn danger" data-del="${i}" aria-label="삭제">✕</button>
            </span></li>`).join('') : '<li class="subtle">비어 있음</li>';
        el.querySelector('#ce-count').textContent = `${c.items.length}개`;
        el.querySelector('#ce-clear').disabled = !c.items.length;
      };
      // 전체 삭제: 목록만 비움 — [적용]을 눌러야 시간표에 반영, [취소]하면 그대로
      el.querySelector('#ce-clear').addEventListener('click', () => {
        c.items = [];
        paint();
        toast('목록을 비웠습니다. [적용]을 눌러야 반영됩니다.');
      });
      paint();
      list.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const i = Number(b.dataset.up ?? b.dataset.down ?? b.dataset.del);
        if (b.dataset.del != null) c.items.splice(i, 1);
        else {
          const j = b.dataset.up != null ? i - 1 : i + 1;
          [c.items[i], c.items[j]] = [c.items[j], c.items[i]];
        }
        paint();
      });
      el.querySelector('#ce-add').addEventListener('submit', async (e) => {
        e.preventDefault();
        const inp = el.querySelector('#ce-name');
        const name = inp.value.trim();
        if (!name) return;
        const it = await resolveItem(name);
        if (it == null) return;
        if (c.items.includes(it)) return toast('이미 있습니다.', 'warn');
        c.items.push(it);
        inp.value = '';
        paint();
        inp.focus();
      });
      el.querySelector('#ce-ok').addEventListener('click', () => {
        c.note = el.querySelector('#ce-note').value.trim();
        const copyTo = $$('.copy-days input:checked', el).map((x) => Number(x.value));
        close({ copyTo });
      });
    },
  });
  if (!res) return;
  if (res.moveTo) {
    const to = teacherById(res.moveTo);
    const ok = await confirmBox(`${place(d, slotId, tid)} 칸의 ${c.items.length}개(학생·메모)를\n${place(d, slotId, res.moveTo)} 칸으로 옮길까요?`
      + (cellOf(work.grid, d, slotId, res.moveTo).items.length ? `\n(${to?.name || ''} 칸에 이미 있는 학생 뒤에 덧붙입니다)` : ''), { ok: '옮기기' });
    if (!ok) return editCell(d, slotId, tid);
    moveCell([d, slotId, tid], [d, slotId, res.moveTo], c);
    return redrawGrid();
  }
  setCell(work.grid, d, slotId, tid, c);
  const added = c.items.filter((x) => !before.includes(x)).map(itemLabel);
  const removed = before.filter((x) => !c.items.includes(x)).map(itemLabel);
  const where = place(d, slotId, tid);
  if (added.length) changes.push(`${where}: +${added.join(', +')}`);
  if (removed.length) changes.push(`${where}: -${removed.join(', -')}`);
  if (!added.length && !removed.length) changes.push(`${where}: 순서/메모 수정`);
  for (const x of res.copyTo) {
    setCell(work.grid, x, slotId, tid, structuredClone(c));
    changes.push(`${place(x, slotId, tid)}: ${DAY_NAMES[d]}요일과 동일하게`);
  }
  redrawGrid();
}

// 이름 → 학생 id / 동명이인 선택 / 신규 등록 / 메모 항목
async function resolveItem(name) {
  const same = activeStudents().filter((s) => s.name === name);
  if (same.length === 1) return same[0].id;
  if (same.length > 1) {
    const r = await formModal('동명이인 선택', [{ name: 'id', label: name, type: 'select',
      options: same.map((s) => ({ value: s.id, label: `${s.name} ${s.grade} ${s.school}` })) }], { ok: '선택' });
    return r ? Number(r.id) : null;
  }
  const withdrawn = state.students.find((s) => s.name === name && s.status !== 'active');
  const r = await modal({
    title: `"${name}"`,
    body: `<p>등록된 재원생이 아닙니다.${withdrawn ? ' (같은 이름의 퇴원 학생이 있습니다)' : ''}</p>`,
    foot: `<button class="btn" data-close>취소</button>
      <button class="btn" data-v="label">메모 항목으로 추가</button>
      <button class="btn btn-primary" data-v="new">신규 학생으로 등록</button>`,
    onMount: (el, close) => el.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => close(b.dataset.v))),
  });
  if (r === 'label') return name;
  if (r !== 'new') return null;
  const f = await formModal('신규 학생 등록', [
    { name: 'name', label: '이름', value: name, required: true },
    { name: 'grade', label: '학년', placeholder: '예: 초3, 중1' },
    { name: 'school', label: '학교' },
    { name: 'enrolled_on', label: '등록일', type: 'date', value: today() },
  ], { ok: '등록' });
  if (!f) return null;
  const s = await guard(() => api.saveStudent({ ...f, status: 'active' }), `${f.name} 등록 완료`);
  state.students.push(s);
  return s.id;
}

// ---------- 학생별 배치 ----------
async function placeStudent(presetName = '') {
  let sid = null;
  await modal({
    title: '학생별 시간표 배치',
    wide: true,
    body: `
      <form class="add-row" id="ps-find"><input id="ps-name" list="dl-students" placeholder="학생 이름" value="${esc(presetName)}" autocomplete="off">
        <button class="btn" type="submit">불러오기</button></form>
      <div id="ps-body" class="subtle">학생을 선택하세요.</div>`,
    foot: '<button class="btn btn-primary" data-close>닫기</button>',
    onMount: (el) => {
      const body = el.querySelector('#ps-body');
      const paint = () => {
        const s = studentById(sid);
        const ps = placementsOf(work, sid);
        body.innerHTML = `
          <h3>${esc(s.name)} <small class="subtle">${esc(s.grade)}</small> · 주 ${ps.length}회</h3>
          <ul class="edit-list">${ps.map((p, i) => `<li>${esc(placementText(p))}<button class="icon-btn danger" data-rm="${i}" aria-label="삭제">✕</button></li>`).join('') || '<li class="subtle">배정 없음</li>'}</ul>
          <form class="add-row wrap" id="ps-add">
            <select name="day">${DAYS.map((d) => `<option value="${d}">${DAY_NAMES[d]}</option>`).join('')}</select>
            <select name="slot">${curSlots().map((x) => `<option value="${x.id}">${esc(x.label)}</option>`).join('')}</select>
            <select name="tid">${gridTeachers(work).map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
            <button class="btn btn-primary" type="submit">추가</button>
          </form>`;
        body.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
          const p = ps[Number(b.dataset.rm)];
          const c = cellOf(work.grid, p.day, p.slot, p.tid);
          setCell(work.grid, p.day, p.slot, p.tid, { ...c, items: c.items.filter((x) => x !== sid) });
          changes.push(`${place(p.day, p.slot, p.tid)}: -${s.name}`);
          paint(); redrawGrid();
        }));
        body.querySelector('#ps-add').addEventListener('submit', (e) => {
          e.preventDefault();
          const f = e.target;
          const c = cellOf(work.grid, f.day.value, f.slot.value, f.tid.value);
          if (c.items.includes(sid)) return toast('이미 배정되어 있습니다.', 'warn');
          setCell(work.grid, f.day.value, f.slot.value, f.tid.value, { ...c, items: [...c.items, sid] });
          changes.push(`${place(f.day.value, f.slot.value, f.tid.value)}: +${s.name}`);
          paint(); redrawGrid();
        });
      };
      el.querySelector('#ps-find').addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = el.querySelector('#ps-name').value.trim();
        if (!name) return;
        const it = await resolveItem(name);
        if (typeof it !== 'number') return;
        sid = it; paint();
      });
      if (presetName) el.querySelector('#ps-find').requestSubmit();
    },
  });
}

// ---------- 저장 ----------
// 칸 단위 변경분(추가/삭제 학생, 메모) 계산
function diffGrids(a, b) {
  const out = [];
  for (const d of DAYS) for (const s of curSlots()) for (const t of state.teachers) {
    const x = cellOf(a, d, s.id, t.id), y = cellOf(b, d, s.id, t.id);
    const add = y.items.filter((i) => !x.items.includes(i));
    const rm = x.items.filter((i) => !y.items.includes(i));
    const note = x.note !== y.note ? y.note : null;
    if (add.length || rm.length || note !== null) out.push({ d, s: s.id, t: t.id, add, rm, note });
  }
  return out;
}

async function saveHere() {
  if (draftMode) {
    const sc = slotsChanged();
    const saved = await guard(async () => {
      const r = await api.saveDraft({ id: work.id, title: work.title, memo: work.memo, grid: work.grid, changes });
      if (sc) {
        const all = { ...(state.settings.draft_slots || {}), [work.id]: workSlots };
        await api.saveSettings('draft_slots', all);
        state.settings.draft_slots = all;
      }
      return r;
    }, '예비 시간표에 저장했습니다.');
    drafts = drafts.map((d) => (d.id === saved.id ? saved : d));
    editing = false; work = null; workSlots = null; changes = []; window.__dirty = false;
    return draw();
  }
  const v = version();
  const nx = nextVersionAfter(v);
  const later = state.versions.filter((x) => x.effective_from > v.effective_from);
  const summary = changes.slice(0, 15).join('\n') + (changes.length > 15 ? `\n… 외 ${changes.length - 15}건` : '');
  const res = await modal({
    title: '시간표 저장',
    body: `<p class="pre">[${v.effective_from}] 버전에 변경 ${changes.length}건을 저장합니다.
${fmtDate(v.effective_from)}부터${nx ? ` ${fmtDate(addDays(nx.effective_from, -1))}까지` : ''}의 업무일지에 자동 반영됩니다.</p>
      <pre class="pre subtle small">${esc(summary)}</pre>
      ${later.length ? `<label class="check"><input type="checkbox" id="sv-later" checked>
        이후 버전(${later.map((x) => x.effective_from).join(', ')})에도 같은 변경 적용</label>` : ''}`,
    foot: '<button class="btn" data-close>취소</button><button class="btn btn-primary" id="sv-ok">저장</button>',
    onMount: (el, close) => el.querySelector('#sv-ok').addEventListener('click', () => close({ later: !!el.querySelector('#sv-later')?.checked })),
  });
  if (!res) return;
  const diff = diffGrids(v.grid, work.grid);
  await guard(async () => {
    await api.saveVersion({ ...work, changes });
    if (slotsChanged()) await api.saveSettings('slots', workSlots);
    if (res.later) for (const lv of later) {
      const g = structuredClone(lv.grid);
      for (const c of diff) {
        const cur = cellOf(g, c.d, c.s, c.t);
        const items = cur.items.filter((i) => !c.rm.includes(i));
        for (const i of c.add) if (!items.includes(i)) items.push(i);
        setCell(g, c.d, c.s, c.t, { items, note: c.note ?? cur.note });
      }
      await api.saveVersion({ ...lv, grid: g, changes: [`${v.effective_from} 버전 변경 반영`, ...changes] });
    }
  }, '시간표를 저장했습니다.');
  await reload();
  editing = false; work = null; workSlots = null; changes = []; window.__dirty = false;
  draw();
}

async function saveNew() {
  const f = await formModal('새 적용일로 저장', [
    { name: 'effective_from', label: '적용 시작일', type: 'date', value: addDays(today(), 1), required: true,
      hint: '이 날짜부터의 업무일지에 새 시간표가 적용됩니다. 기존 버전은 그 전날까지 유지됩니다.' },
    { name: 'title', label: '제목/메모', placeholder: '예: 10월 시간표, 김OO 신규', value: '' },
  ], { ok: '저장' });
  if (!f) return;
  if (state.versions.some((x) => x.effective_from === f.effective_from))
    return toast('같은 적용일의 버전이 이미 있습니다. 해당 버전을 선택해 편집하세요.', 'err');
  const later = state.versions.filter((x) => x.effective_from > f.effective_from);
  if (later.length && !(await confirmBox(`${f.effective_from} 이후에 적용되는 버전이 ${later.length}개 있습니다. 이 변경은 그 버전들에는 반영되지 않습니다. 계속할까요?`))) return;
  const saved = await guard(async () => {
    const r = await api.saveVersion({ effective_from: f.effective_from, title: f.title, memo: work.memo || '', grid: work.grid, changes });
    if (slotsChanged()) await api.saveSettings('slots', workSlots);
    return r;
  }, '새 시간표 버전을 저장했습니다.');
  await reload();
  versionId = saved.id;
  editing = false; work = null; workSlots = null; changes = []; window.__dirty = false;
  draw();
}

async function createFirst() {
  const f = await formModal('새 시간표', [
    { name: 'effective_from', label: '적용 시작일', type: 'date', value: today(), required: true },
    { name: 'title', label: '제목', value: '' },
  ]);
  if (!f) return;
  const saved = await guard(() => api.saveVersion({ ...f, memo: '', grid: {} }), '생성했습니다.');
  await reload();
  versionId = saved.id;
  startEdit();
}

async function manageVersions() {
  await modal({
    title: '시간표 버전 관리',
    wide: true,
    body: `<p class="subtle">각 버전은 <b>적용 시작일</b>부터 다음 버전 전날까지 사용됩니다. 업무일지는 날짜에 맞는 버전으로 자동 생성됩니다.</p>
      <div class="table-scroll"><table class="list"><thead><tr><th>적용 기간</th><th>제목</th><th>수정</th><th></th></tr></thead>
      <tbody>${[...state.versions].reverse().map((v) => `<tr>
        <td>${versionRange(v)}</td><td>${esc(v.title)}</td><td class="subtle">${fmtDateTime(v.updated_at)} ${esc(v.updated_by)}</td>
        <td class="row-actions"><button class="btn btn-sm" data-edit="${v.id}">수정</button>
          <button class="btn btn-sm" data-copy="${v.id}">복사</button>
          <button class="btn btn-sm btn-danger" data-del="${v.id}" ${state.versions.length < 2 ? 'disabled' : ''}>삭제</button></td></tr>`).join('')}
      </tbody></table></div>`,
    foot: '<button class="btn btn-primary" data-close>닫기</button>',
    onMount: (el, close) => {
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('button[data-edit],button[data-copy],button[data-del]');
        if (!b) return;
        const v = state.versions.find((x) => x.id === Number(b.dataset.edit || b.dataset.copy || b.dataset.del));
        if (b.dataset.edit) {
          const f = await formModal('버전 정보 수정', [
            { name: 'effective_from', label: '적용 시작일', type: 'date', value: v.effective_from, required: true },
            { name: 'title', label: '제목', value: v.title },
            { name: 'memo', label: '하단 메모', type: 'textarea', value: v.memo },
          ]);
          if (!f) return;
          await guard(() => api.saveVersion({ ...v, ...f, changes: ['버전 정보 수정'] }), '수정했습니다.');
        } else if (b.dataset.copy) {
          const f = await formModal('버전 복사', [
            { name: 'effective_from', label: '새 적용 시작일', type: 'date', value: addDays(today(), 1), required: true },
            { name: 'title', label: '제목', value: `${v.title} 복사` },
          ]);
          if (!f) return;
          const s = await guard(() => api.saveVersion({ effective_from: f.effective_from, title: f.title, memo: v.memo, grid: v.grid, changes: [`${v.effective_from} 버전 복사`] }), '복사했습니다.');
          versionId = s.id;
        } else {
          if (!(await confirmBox(`[${v.effective_from}] 버전을 삭제할까요?\n해당 기간의 업무일지는 이전 버전 시간표로 표시됩니다. (작성된 일지 내용은 유지)`, { ok: '삭제', danger: true }))) return;
          await guard(() => api.deleteVersion(v.id), '삭제했습니다.');
          if (versionId === v.id) versionId = null;
        }
        await reload();
        versionId = state.versions.find((x) => x.id === versionId)?.id ?? versionFor(today())?.id ?? null;
        close(true);
        draw();
      });
    },
  });
}

// ---------- 인쇄 ----------
async function printDialog() {
  const v = editing ? work : version();
  if (!v) return;
  const ts = gridTeachers(v);
  const f = await formModal('시간표 인쇄 (A4)', [
    { name: 'mode', label: '인쇄 형식', type: 'select', value: 'week', options: [
      { value: 'week', label: '주간 전체 — A4 가로 1장' },
      { value: 'days', label: '요일별 — 요일마다 A4 세로 1장' },
      { value: 'teachers', label: '선생님별 — 선생님마다 A4 세로 1장' },
    ] },
    { name: 'teacher', label: '선생님 (선생님별 인쇄 시)', type: 'select', value: '',
      options: [{ value: '', label: '전체 선생님' }, ...ts.map((t) => ({ value: t.id, label: t.name }))] },
  ], { ok: '인쇄' });
  if (!f) return;
  // 예비 시간표: 겹침(중복) 목록과 이름 옆 * 도 함께 인쇄
  let dup = null;
  if (draftMode) {
    const { dups, dupKeys } = draftChecks(v.grid);
    dup = { keys: dupKeys, list: dups.map(({ d, s, it, ts: tt }) => ({ d, slot: s.id, tids: tt, text: `${DAY_NAMES[d]} ${s.label} ${itemLabel(it)} (${tt.map((t) => teacherById(t)?.name || t).join('·')})` })) };
  }
  printTimetable(v, f.mode, f.teacher ? [Number(f.teacher)] : ts.map((t) => t.id), { dup, draft: draftMode, slotList: curSlots() });
}

// ---------- 예비 시간표 (관리자 전용) ----------
async function loadDrafts() {
  drafts = await guard(() => api.getDrafts());
  if (!drafts.some((d) => d.id === draftId)) draftId = drafts[0]?.id ?? null;
}

async function switchMode(toDraft) {
  if (toDraft === draftMode) return;
  if (toDraft) await loadDrafts();
  draftMode = toDraft;
  if (!toDraft) versionId = versionFor(today())?.id ?? versionId;
  draw();
}

// 현재(오늘 적용 중인) 시간표를 그대로 복사해 새 초안 만들기
async function newDraft() {
  const base = versionFor(today());
  if (!base) return toast('먼저 시간표를 만들어 주세요.', 'err');
  const m = Number(today().slice(5, 7));
  const f = await formModal('새 예비 시간표', [
    { name: 'title', label: '이름', value: `${m === 12 ? 1 : m + 1}월 예비 시간표`, required: true },
  ], { ok: '만들기', extra: `<p class="subtle small">현재 시간표(${esc(base.effective_from)} ${esc(base.title || '')})를 그대로 복사해 시작합니다. 선생님들에게는 보이지 않습니다.</p>` });
  if (!f) return;
  const d = await guard(() => api.saveDraft({ title: f.title, memo: base.memo || '', grid: base.grid, base_version_id: base.id }), '예비 시간표를 만들었습니다.');
  await loadDrafts();
  draftId = d.id;
  draw();
}

async function renameDraft() {
  const d = draftRow();
  const f = await formModal('예비 시간표 이름 변경', [{ name: 'title', label: '이름', value: d.title, required: true }]);
  if (!f) return;
  const saved = await guard(() => api.saveDraft({ id: d.id, title: f.title, memo: d.memo, grid: d.grid }));
  drafts = drafts.map((x) => (x.id === saved.id ? saved : x));
  draw();
}

async function deleteDraft() {
  const d = draftRow();
  if (!(await confirmBox(`예비 시간표 "${d.title}"를 삭제할까요?\n현재 시간표와 업무일지에는 영향이 없습니다.`, { ok: '삭제', danger: true }))) return;
  await guard(() => api.deleteDraft(d.id), '삭제했습니다.');
  await loadDrafts();
  draw();
}

const diffText = (x) => `${place(x.d, x.s, x.t)}: ${[...x.add.map((i) => '+' + itemLabel(i)), ...x.rm.map((i) => '-' + itemLabel(i)), ...(x.note !== null ? ['메모 변경'] : [])].join(' ')}`;

// 확정: 적용 시작일부터 예비 시간표가 실제 시간표가 됨 (그날부터 업무일지 자동 배정, 그 전 일지는 그대로)
async function confirmDraft() {
  const d = draftRow();
  const base = versionFor(today());
  const diffs = diffGrids(base?.grid || {}, d.grid);
  const ds0 = draftSlots(d.id);
  const ds = ds0 && JSON.stringify(ds0) !== JSON.stringify(slots()) ? ds0 : null;
  const res = await modal({
    title: `"${d.title}" 확정`,
    wide: true,
    body: `
      <div class="field"><label for="cf-date">적용 시작일</label><input type="date" id="cf-date" value="${today()}">
        <small class="hint">이 날짜부터 예비 시간표가 <b>실제 시간표</b>가 되고, 그날부터의 <b>선생님 업무일지가 자동으로</b> 새 시간표대로 배정됩니다. 그 전 날짜의 시간표·업무일지는 그대로입니다.</small></div>
      <div id="cf-warn"></div>
      ${ds ? `<label class="check"><input type="checkbox" id="cf-slots" checked> 교시 시간도 예비 시간표대로 바꾸기
        <small class="subtle">(${esc(ds.filter((x, i) => JSON.stringify(x) !== JSON.stringify(slots().find((y) => y.id === x.id))).map((x) => `${x.label} ${x.time}`).join(', '))})</small></label>` : ''}
      <h4 class="sc-h">현재 시간표와 다른 칸 ${diffs.length}개</h4>
      ${diffs.length ? `<pre class="pre small cf-list">${esc(diffs.slice(0, 40).map(diffText).join('\n'))}${diffs.length > 40 ? `\n… 외 ${diffs.length - 40}칸` : ''}</pre>`
        : '<p class="subtle">현재 시간표와 같습니다.</p>'}`,
    foot: '<button class="btn" data-close>취소</button><button class="btn btn-danger" id="cf-ok">확정</button>',
    onMount: (el, close) => {
      const warn = () => {
        const date = el.querySelector('#cf-date').value;
        const same = state.versions.find((x) => x.effective_from === date);
        const later = state.versions.filter((x) => x.effective_from > date);
        el.querySelector('#cf-warn').innerHTML = [
          date < today() ? '<p class="alert-box">⚠ 지난 날짜입니다. 그날 이후 이미 쓴 업무일지의 학생 명단도 새 시간표 기준으로 바뀝니다 (적어 둔 기록은 지워지지 않고 "시간표 외"로 남습니다).</p>' : '',
          same ? `<p class="alert-box">이 날짜에 이미 시간표(${esc(same.title || same.effective_from)})가 있어, 그 내용을 예비 시간표로 <b>바꿉니다</b>.</p>` : '',
          later.length ? `<p class="alert-box">이 날짜 뒤에 적용될 시간표가 ${later.length}개 있습니다 (${later.map((x) => esc(x.effective_from)).join(', ')}). 그 날짜부터는 그 시간표가 다시 적용됩니다.</p>` : '',
        ].join('');
      };
      el.querySelector('#cf-date').addEventListener('change', warn);
      warn();
      el.querySelector('#cf-ok').addEventListener('click', () => {
        const date = el.querySelector('#cf-date').value;
        if (!date) return toast('적용 시작일을 고르세요.', 'err');
        close({ date, slots: !!el.querySelector('#cf-slots')?.checked });
      });
    },
  });
  if (!res) return;
  const { date } = res;
  const changesTxt = [`예비 시간표 "${d.title}" 확정 (${date}부터)`, ...diffs.slice(0, 60).map(diffText)];
  const same = state.versions.find((x) => x.effective_from === date);
  await guard(async () => {
    if (same) await api.saveVersion({ ...same, grid: d.grid, changes: changesTxt });
    else await api.saveVersion({ effective_from: date, title: `예비 확정: ${d.title}`, memo: d.memo || base?.memo || '', grid: d.grid, changes: changesTxt });
    if (ds && res.slots) await api.saveSettings('slots', ds);
    const saved = await api.saveDraft({ id: d.id, title: d.title, memo: d.memo, grid: d.grid, confirm: true, confirmed_from: date });
    drafts = drafts.map((x) => (x.id === saved.id ? saved : x));
  }, `확정했습니다. ${date}부터 시간표와 업무일지에 반영됩니다.`);
  await reload();
  draftMode = false;
  versionId = state.versions.find((x) => x.effective_from === date)?.id ?? versionFor(today())?.id;
  draw();
}
