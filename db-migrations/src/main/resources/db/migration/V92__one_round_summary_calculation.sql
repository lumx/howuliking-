-- Keep the indexed batch plan for workers and use it for individual reads as well.
create function compute_round_summaries(targets uuid[])
returns setof round_summaries language sql stable set search_path from current as $$
    with invitations as (
        select round_id, count(*)::integer invited_count
        from round_recipients where round_id = any(targets) group by round_id
    ), votes as (
        select round_id, count(*)::integer voted_count
        from ballots where round_id = any(targets) group by round_id
    ), scores as (
        -- Keep each score lookup on the question index as the score table grows.
        select q.round_id, q.position, s.score_count, s.score_total
        from round_questions q cross join lateral (
            select count(*) score_count, coalesce(sum(bs.score), 0) score_total
            from ballot_scores bs where bs.question_id = q.id
        ) s where q.round_id = any(targets)
    ), totals as (
        select round_id, sum(score_count)::integer score_count, sum(score_total)::integer score_total,
            array_agg(score_total::integer order by position) question_totals
        from scores group by round_id
    )
    select r.id, coalesce(i.invited_count, 0), coalesce(v.voted_count, 0), coalesce(t.score_count, 0),
        coalesce(t.score_total, 0), coalesce(t.question_totals, array[]::integer[])
    from rounds r left join invitations i on i.round_id = r.id
    left join votes v on v.round_id = r.id
    left join totals t on t.round_id = r.id
    where r.id = any(targets);
$$;

create or replace function compute_round_summary(target uuid)
returns table (round_id uuid, invited_count integer, voted_count integer, score_count integer,
    score_total integer, question_totals integer[])
language sql stable set search_path from current as $$
    select * from compute_round_summaries(array[target]);
$$;

create or replace function refresh_round_summaries(targets uuid[])
returns void language sql set search_path from current as $$
    insert into round_summaries
    select * from compute_round_summaries(targets)
    on conflict (round_id) do update
        set invited_count = excluded.invited_count, voted_count = excluded.voted_count,
            score_count = excluded.score_count, score_total = excluded.score_total,
            question_totals = excluded.question_totals;
$$;

create or replace function refresh_round_summary(target uuid)
returns void language sql set search_path from current as $$
    select refresh_round_summaries(array[target]);
$$;
