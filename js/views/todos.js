// 할 일: 선생님마다 개인 할 일(내용·기한·중요·메모). 선생님은 본인 것만, 관리자는 모든 사람 것을 보고 선생님에게 등록할 수 있음
import { api } from '../api.js?v=202612142131';
import { state, isAdmin } from '../store.js?v=202612142131';
import { esc, today, addDays, guard, modal, confirmBox, toast, WEEKDAYS, weekday } from '../util.js?v=202612142131';

let root, owner = '', filter = 'open', list = [], users = [];

export async function render(el) {
  root = el;
  root.innerHTML = '<div class="loading">불러오는 중…</div>';
  if (isAdmin() && !users.length) users = (await api.listUsers().catch(() => [])).filter((u) => u.active);
  if (!isAdmin()) owner = state.user.login_id;
  await load();
}

async function load() {
  try {
    list = await api.getTodos(isAdmin() ? owner || null : null);
  } catch (e) {
    root.innerHTML = `<div class="empty">할 일 목록을 불러오지 못했습니다.<br><small class="subtle">${esc(e.message)}</small></div>`;
    return;
  }
  draw();
}

const userName = (login) => {
  if (login === state.user.login_id) return '나';
  const u = users.find((x) => x.login_id === login);
  return u ? u.name || u.login_id : login;
};
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}(${WEEKDAYS[weekday(d)]})`;

// 기한 표시: 지남 / 오늘 / 내일 / D-n
export function dueBadge(t) {
  if (!t.due_date) return '';
  if (t.done) return `<span class="todo-due">${md(t.due_date)}</span>`;
  const t0 = today();
  const days = Math.round((new Date(t.due_date) - new Date(t0)) / 86400000);
  const label = days < 0 ? `${-days}일 지남` : days === 0 ? '오늘까지' : days === 1 ? '내일까지' : `D-${days}`;
  const cls = days < 0 ? 'due-over' : days <= 1 ? 'due-soon' : '';
  return `<span class="todo-due ${cls}">${md(t.due_date)} · ${label}</span>`;
}

export function sortTodos(xs) {
  return [...xs].sort((a, b) => (a.done - b.done)
    || (a.done ? String(b.done_at || '').localeCompare(String(a.done_at || '')) : 0)
    || (a.due_date || '9999').localeCompare(b.due_date || '9999')
    || (b.important - a.important) || b.id - a.id);
}

function itemHtml(t) {
  const showOwner = isAdmin() && !owner;
  const assigned = t.created_by && t.created_by !== t.owner;
  return `<li class="todo ${t.done ? 'is-done' : ''} ${t.important ? 'is-important' : ''}" data-id="${t.id}">
    <label class="todo-check" title="${t.done ? '완료 취소' : '완료'}"><input type="checkbox" data-done="${t.id}" ${t.done ? 'checked' : ''}><span></span></label>
    <button class="todo-body" data-edit="${t.id}">
      <span class="todo-title">${t.important ? '<b class="todo-star">★</b> ' : ''}${esc(t.title)}</span>
      ${t.memo ? `<span class="todo-memo pre">${esc(t.memo)}</span>` : ''}
      <span class="todo-meta">${dueBadge(t)}
        ${showOwner ? `<span class="badge">${esc(userName(t.owner))}</span>` : ''}
        ${assigned ? `<span class="subtle small">${t.created_by === state.user.login_id ? '내가 등록' : `${esc(userName(t.created_by))} 등록`}</span>` : ''}
        ${t.done && t.done_at ? `<span class="subtle small">완료 ${t.done_at.slice(5, 10).replace('-', '/')}</span>` : ''}</span>
    </button>
    <button class="icon-btn danger" data-del="${t.id}" aria-label="삭제">✕</button>
  </li>`;
}

function draw() {
  const sorted = sortTodos(list);
  const open = sorted.filter((t) => !t.done), done = sorted.filter((t) => t.done);
  const over = open.filter((t) => t.due_date && t.due_date < today()).length;
  const shown = filter === 'open' ? open : filter === 'done' ? done : sorted;
  root.innerHTML = `
    <div class="toolbar">
      <div class="tb-group"><h1 class="page-title">할 일</h1>
        ${isAdmin() ? `<select id="td-owner" aria-label="누구의 할 일">
          <option value="">전체 선생님</option>
          ${users.map((u) => `<option value="${esc(u.login_id)}" ${u.login_id === owner ? 'selected' : ''}>${esc(u.login_id === state.user.login_id ? '내 할 일' : u.name || u.login_id)}</option>`).join('')}
        </select>` : ''}</div>
      <div class="seg" role="tablist">
        ${[['open', `해야 할 일 ${open.length}`], ['done', `완료 ${done.length}`], ['all', '전체']].map(([k, l]) =>
          `<button role="tab" data-filter="${k}" class="${filter === k ? 'on' : ''}">${l}</button>`).join('')}
      </div>
    </div>
    <form class="card todo-add" id="td-add">
      <input id="td-title" placeholder="할 일을 입력하세요 (예: 하루글쓰기 p1~10 스캔)" autocomplete="off" required>
      <div class="todo-add-row">
        <label class="small">기한 <input type="date" id="td-due"></label>
        <span class="todo-quick">${[['오늘', 0], ['내일', 1], ['1주일', 7]].map(([l, n]) => `<button type="button" class="btn btn-sm" data-quick="${n}">${l}</button>`).join('')}</span>
        <label class="check small"><input type="checkbox" id="td-imp"> 중요</label>
        ${isAdmin() ? `<select id="td-for" aria-label="담당">
          ${users.map((u) => `<option value="${esc(u.login_id)}" ${u.login_id === (owner || state.user.login_id) ? 'selected' : ''}>${esc(u.login_id === state.user.login_id ? '나' : u.name || u.login_id)}</option>`).join('')}
        </select>` : ''}
        <button class="btn btn-primary" type="submit">추가</button>
      </div>
    </form>
    ${over && filter !== 'done' ? `<div class="alert-box alert-red small">기한이 지난 할 일 ${over}건</div>` : ''}
    ${shown.length ? `<ul class="todo-list">${shown.map(itemHtml).join('')}</ul>`
      : `<div class="empty">${filter === 'done' ? '완료한 할 일이 없습니다.' : '할 일이 없습니다. 위에 입력해 추가하세요.'}</div>`}`;
  bind();
}

function bind() {
  root.querySelector('#td-owner')?.addEventListener('change', (e) => { owner = e.target.value; load(); });
  root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.filter; draw(); }));
  root.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => { root.querySelector('#td-due').value = addDays(today(), Number(b.dataset.quick)); }));
  root.querySelector('#td-add').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = root.querySelector('#td-title').value.trim();
    if (!title) return;
    const p = { title, due_date: root.querySelector('#td-due').value || null, important: root.querySelector('#td-imp').checked, memo: '' };
    if (isAdmin()) p.owner = root.querySelector('#td-for').value;
    const r = await guard(() => api.saveTodo(p), '추가했습니다.').catch(() => null);
    if (!r) return;
    if (!isAdmin() || !owner || r.owner === owner) list.push(r);
    filter = filter === 'done' ? 'open' : filter;
    draw();
    root.querySelector('#td-title').focus();
  });
  const ul = root.querySelector('.todo-list');
  if (!ul) return;
  ul.addEventListener('change', async (e) => {
    const id = Number(e.target.dataset.done);
    if (!id) return;
    const t = list.find((x) => x.id === id);
    const r = await guard(() => api.saveTodo({ ...t, done: e.target.checked })).catch(() => null);
    if (r) { Object.assign(t, r); if (r.done) toast('완료했습니다.'); }
    draw();
  });
  ul.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    if (ed) return editTodo(list.find((x) => x.id === Number(ed.dataset.edit)));
    if (del) {
      const t = list.find((x) => x.id === Number(del.dataset.del));
      if (!(await confirmBox(`"${t.title}"을(를) 삭제할까요?`, { ok: '삭제', danger: true }))) return;
      try { await guard(() => api.deleteTodo(t.id), '삭제했습니다.'); } catch { return; }
      list = list.filter((x) => x.id !== t.id);
      draw();
    }
  });
}

async function editTodo(t) {
  const res = await modal({
    title: '할 일 수정',
    body: `<form class="form" id="te-form">
      <div class="field"><label for="te-title">내용</label><input id="te-title" value="${esc(t.title)}" required></div>
      <div class="field"><label for="te-due">기한</label><input type="date" id="te-due" value="${esc(t.due_date || '')}">
        <small class="hint">비우면 기한 없음</small></div>
      <div class="field"><label class="check"><input type="checkbox" id="te-imp" ${t.important ? 'checked' : ''}> 중요</label>
        <label class="check"><input type="checkbox" id="te-done" ${t.done ? 'checked' : ''}> 완료</label></div>
      <div class="field"><label for="te-memo">메모</label><textarea id="te-memo" rows="5" placeholder="자세한 내용, 진행 상황 등">${esc(t.memo || '')}</textarea></div>
      ${isAdmin() ? `<p class="subtle small">담당: ${esc(userName(t.owner))}${t.created_by !== t.owner ? ` · ${esc(userName(t.created_by))} 등록` : ''}</p>` : ''}
    </form>`,
    foot: '<button class="btn" data-close>취소</button><button class="btn btn-primary" id="te-ok">저장</button>',
    onMount: (el, close) => el.querySelector('#te-ok').addEventListener('click', () => {
      const title = el.querySelector('#te-title').value.trim();
      if (!title) return toast('내용을 입력하세요.', 'err');
      close({ title, due_date: el.querySelector('#te-due').value || null, important: el.querySelector('#te-imp').checked,
        done: el.querySelector('#te-done').checked, memo: el.querySelector('#te-memo').value });
    }),
  });
  if (!res) return;
  const r = await guard(() => api.saveTodo({ id: t.id, ...res }), '저장했습니다.').catch(() => null);
  if (r) Object.assign(t, r);
  draw();
}
