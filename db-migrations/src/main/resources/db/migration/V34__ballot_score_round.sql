-- Receipts follow the ballot; aggregate rebuilds follow the question. Both must refer to the same round.
alter table ballot_scores add column round_id uuid;
update ballot_scores s set round_id=b.round_id from ballots b where b.id=s.ballot_id;
alter table ballots add unique (round_id,id);
alter table round_questions add unique (round_id,id);
alter table ballot_scores
    alter column round_id set not null,
    add constraint score_ballot_round foreign key (round_id,ballot_id) references ballots(round_id,id) on delete cascade,
    add constraint score_question_round foreign key (round_id,question_id) references round_questions(round_id,id) on delete cascade,
    drop constraint ballot_scores_ballot_id_fkey,
    drop constraint ballot_scores_question_id_fkey;

-- Older API instances omit round_id. New writers supply it for the whole batch.
create function fill_score_round() returns trigger language plpgsql set search_path from current as $$
begin
    select round_id into new.round_id from ballots where id=new.ballot_id;
    return new;
end $$;
create trigger fill_score_round before insert on ballot_scores
    for each row when (new.round_id is null) execute function fill_score_round();
