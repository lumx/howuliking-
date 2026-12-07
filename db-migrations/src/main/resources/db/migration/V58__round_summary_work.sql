create table round_summary_work (
    id bigint generated always as identity primary key,
    round_id uuid not null references rounds(id) on delete cascade,
    queued_at timestamptz not null default clock_timestamp()
);

create index round_summary_work_round on round_summary_work(round_id);

create function compute_round_summary(target uuid)
returns table (round_id uuid, invited_count integer, voted_count integer, score_count integer,
    score_total integer, question_totals integer[])
language sql stable set search_path from current as $$
    select r.id,
        (select count(*)::integer from round_recipients rr where rr.round_id = r.id),
        (select count(*)::integer from ballots b where b.round_id = r.id),
        q.score_count, q.score_total, q.totals
    from rounds r
    cross join lateral (
        select coalesce(sum(score_count), 0)::integer score_count,
            coalesce(sum(score_total), 0)::integer score_total,
            coalesce(array_agg(score_total::integer order by position), array[]::integer[]) totals
        from (
            select rq.position, count(bs.score) score_count, coalesce(sum(bs.score), 0) score_total
            from round_questions rq left join ballot_scores bs on bs.question_id = rq.id
            where rq.round_id = r.id group by rq.id
        ) by_question
    ) q
    where r.id = target;
$$;

create or replace function refresh_round_summary(target uuid)
returns void language sql set search_path from current as $$
    insert into round_summaries (round_id, invited_count, voted_count, score_count, score_total, question_totals)
    select c.round_id, c.invited_count, c.voted_count, c.score_count, c.score_total, c.question_totals
    from compute_round_summary(target) c
    on conflict (round_id) do update
        set invited_count = excluded.invited_count, voted_count = excluded.voted_count,
            score_count = excluded.score_count, score_total = excluded.score_total,
            question_totals = excluded.question_totals;
$$;
