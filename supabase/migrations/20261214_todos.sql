-- =====================================================================
--  할 일(To-do) (2026-12-14 추가) — 선생님마다 개인 할 일 목록. 새 테이블·함수만 추가, 기존 데이터는 건드리지 않음
--  선생님: 본인 것만 보고 등록·수정·삭제 / 관리자: 모든 사람 것을 보고, 선생님에게 할 일을 등록할 수 있음
--  이미 운영 중인 DB: 이 파일만 SQL Editor 에서 실행 (다시 실행해도 안전)
-- =====================================================================
create table if not exists todos (
  id serial primary key,
  owner text not null,                       -- 할 일 주인 (로그인 아이디)
  title text not null,
  memo text not null default '',
  due_date date,                             -- 기한 (없으면 null)
  important boolean not null default false,
  done boolean not null default false,
  done_at timestamptz,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists todos_owner_idx on todos (owner, done, due_date);
alter table todos enable row level security;

-- 목록: 선생님 = 본인 것 / 관리자 = p_owner 가 있으면 그 사람 것, 없으면 전체
create or replace function api_get_todos(p_token text, p_owner text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u app_users;
begin
  u := _auth(p_token);
  return (select coalesce(jsonb_agg(to_jsonb(t) order by t.done, t.due_date nulls last, t.id desc), '[]'::jsonb) from todos t
    where (u.role = 'admin' and (p_owner is null or t.owner = p_owner)) or (u.role <> 'admin' and t.owner = u.login_id));
end $$;

create or replace function api_save_todo(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u app_users; r todos; own text; is_done boolean;
begin
  u := _auth(p_token);
  if coalesce(trim(p->>'title'), '') = '' then raise exception 'TITLE_REQUIRED'; end if;
  is_done := coalesce((p->>'done')::boolean, false);
  if (p->>'id') is null then
    own := case when u.role = 'admin' then coalesce(nullif(p->>'owner', ''), u.login_id) else u.login_id end;
    insert into todos (owner, title, memo, due_date, important, done, done_at, created_by)
    values (own, trim(p->>'title'), coalesce(p->>'memo', ''), nullif(p->>'due_date', '')::date,
            coalesce((p->>'important')::boolean, false), is_done, case when is_done then now() end, u.login_id)
    returning * into r;
  else
    update todos set title = trim(p->>'title'), memo = coalesce(p->>'memo', ''), due_date = nullif(p->>'due_date', '')::date,
      important = coalesce((p->>'important')::boolean, false), done = is_done,
      done_at = case when is_done then coalesce(done_at, now()) end, updated_at = now()
    where id = (p->>'id')::int and (u.role = 'admin' or owner = u.login_id) returning * into r;
    if not found then raise exception 'NOT_FOUND'; end if;
  end if;
  return to_jsonb(r);
end $$;

create or replace function api_delete_todo(p_token text, p_id int)
returns void language plpgsql security definer set search_path = public as $$
declare u app_users;
begin
  u := _auth(p_token);
  delete from todos where id = p_id and (u.role = 'admin' or owner = u.login_id);
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;

-- 전체 백업에 할 일 포함
create or replace function api_export(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u app_users;
begin
  u := _admin(p_token);
  perform _audit(u.login_id, 'export', '');
  return jsonb_build_object(
    'exported_at', now(),
    'settings', (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from settings),
    'teachers', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from teachers t),
    'students', (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from students s),
    'versions', (select coalesce(jsonb_agg(to_jsonb(v)), '[]'::jsonb) from timetable_versions v),
    'worklogs', (select coalesce(jsonb_agg(to_jsonb(w)), '[]'::jsonb) from worklogs w),
    'tests', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from tests t),
    'notices', (select coalesce(jsonb_agg(to_jsonb(n)), '[]'::jsonb) from notices n),
    'drafts', (select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) from timetable_drafts d),
    'todos', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from todos t));
end $$;

revoke all on todos from anon, authenticated;
revoke execute on function api_get_todos(text, text), api_save_todo(text, jsonb), api_delete_todo(text, int) from public;
grant execute on function api_get_todos(text, text), api_save_todo(text, jsonb), api_delete_todo(text, int), api_export(text) to anon, authenticated;
