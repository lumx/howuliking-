-- psql input variables are set by scripts/beta-capacity.mjs seed.
begin;
create function pg_temp.fixture_id(kind text, n integer) returns uuid
language sql stable as $$ select md5(current_setting('bench.run') || '/' || kind || '/' || n)::uuid $$;
set local bench.run = :'run';
create temp table viewers on commit drop as
select n, pg_temp.fixture_id('viewer', n) id from generate_series(0, :viewers - 1) n;
insert into accounts(id, auth_subject, display_name, username, accepted_terms_version, accepted_terms_at)
select id, id::text, 'Fixture viewer', left(replace(id::text,'-',''),24), 1, now() from viewers
union all select id, id::text, 'Fixture host', left(replace(id::text,'-',''),24), 1, now()
from (select pg_temp.fixture_id('host',0) id) host;

\if :fixture_push
insert into push_devices(id, user_id, token, supports_round_delivery)
select pg_temp.fixture_id('device', n), pg_temp.fixture_id('host', 0), 'local-fixture-' || :'run' || '-' || n, true
from generate_series(1, :fixture_devices) n;
\endif

insert into friendships(user_id, friend_id)
select pg_temp.fixture_id('host', 0), id from viewers
union all select id, pg_temp.fixture_id('host', 0) from viewers;

create temp table fixture_rounds on commit drop as
select kind, n, pg_temp.fixture_id(kind,n) id from
    (values ('closed', :viewers), ('open', :votes), ('history', :viewers * :history_depth)) workload(kind,size)
    cross join lateral generate_series(0,(size - 1) / :recipients) n where size > 0;
insert into rounds(id,owner_id,title,status,closes_at)
select id, pg_temp.fixture_id('host',0), 'Synthetic capacity round',
    case when kind = 'open' then 'OPEN' else 'CLOSED' end,
    case when kind = 'open' then now() + interval '1 day' else now() - interval '1 day' end
from fixture_rounds;
insert into round_questions(id,round_id,position,prompt)
select pg_temp.fixture_id(kind || '-question',n),id,0,'Rate the fixture' from fixture_rounds;
insert into round_recipients(round_id,user_id)
select r.id, v.id from fixture_rounds r cross join generate_series(0, :recipients - 1) slot
join viewers v on v.n = (r.n * :recipients + slot) % :viewers
where r.n * :recipients + slot < case r.kind
    when 'open' then :votes when 'history' then :viewers * :history_depth else :viewers end;
insert into activity_items(user_id,kind,entity_id,created_at)
select rr.user_id, 'ROUND_INVITE', rr.round_id, case when r.kind='history'
    then now() - make_interval(hours => 1 + r.n * :recipients / :viewers) else now() end
from round_recipients rr join fixture_rounds r on r.id=rr.round_id;
with created as (
    insert into ballots(round_id,voter_id)
    select rr.round_id, rr.user_id from round_recipients rr join fixture_rounds r on r.id=rr.round_id where r.kind='closed'
    returning id,round_id
)
insert into ballot_scores(round_id,ballot_id,question_id,score)
select b.round_id,b.id,q.id,3 from created b join round_questions q on q.round_id=b.round_id;
do $$ declare r record; begin
    for r in select id from fixture_rounds loop perform refresh_round_summary(r.id); end loop;
end $$;
commit;
