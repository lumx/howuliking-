-- A voter must have a recipient row in this round. Erasure removes the ballot
-- before its invitation and refreshes the summary. Removing a whole round
-- still cascades to both tables in the same statement.
alter table ballots add constraint ballot_recipient
    foreign key (round_id, voter_id) references round_recipients(round_id, user_id);

create index reports_reporter on reports(reporter_id) where reporter_id is not null;
create index reports_resolver on reports(resolved_by) where resolved_by is not null;
