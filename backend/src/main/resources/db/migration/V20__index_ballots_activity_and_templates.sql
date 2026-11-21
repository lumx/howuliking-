create index ballot_scores_question on ballot_scores(question_id);
create index ballots_voter_submitted on ballots(voter_id, submitted_at desc);
create index activity_items_entity_kind on activity_items(entity_id, kind);
create index templates_owner_updated on templates(owner_id, updated_at desc);
create index friend_requests_sender on friend_requests(sender_id);
create index friend_requests_recipient on friend_requests(recipient_id);
