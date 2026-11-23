alter table rounds add column publish_key text;
create unique index rounds_publish_key on rounds(owner_id, publish_key);
create index rounds_due on rounds(closes_at) where status = 'OPEN';
create index ballots_voter on ballots(voter_id, round_id);

create table round_invite_sends (
    round_id uuid not null references rounds(id) on delete cascade,
    send_key text not null,
    primary key (round_id, send_key)
);

create table round_summaries (
    round_id uuid primary key references rounds(id) on delete cascade,
    invited_count integer not null,
    voted_count integer not null,
    score_count integer not null,
    score_total integer not null,
    question_totals integer[] not null
);

create function refresh_round_summary(target uuid)
returns void language sql set search_path from current as $$
    insert into round_summaries (round_id, invited_count, voted_count, score_count, score_total, question_totals)
    select r.id, (select count(*) from round_recipients rr where rr.round_id = r.id),
        (select count(*) from ballots b where b.round_id = r.id), q.score_count, q.score_total, q.totals
    from rounds r
    cross join lateral (
        select coalesce(sum(score_count), 0), coalesce(sum(score_total), 0),
            coalesce(array_agg(score_total::integer order by position), array[]::integer[])
        from (
            select rq.position, count(bs.score) score_count, coalesce(sum(bs.score), 0) score_total
            from round_questions rq left join ballot_scores bs on bs.question_id = rq.id
            where rq.round_id = r.id group by rq.id
        ) totals
    ) q(score_count, score_total, totals)
    where r.id = target
    on conflict (round_id) do update
        set invited_count = excluded.invited_count, voted_count = excluded.voted_count,
            score_count = excluded.score_count, score_total = excluded.score_total,
            question_totals = excluded.question_totals;
$$;

select refresh_round_summary(id) from rounds where status <> 'DELETED';
