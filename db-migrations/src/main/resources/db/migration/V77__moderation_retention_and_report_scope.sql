-- Historical final retries recorded the next retry time, expired leases their deadline.
update moderation_reviews set decided_at=least(due_at,now())
where state='EXHAUSTED' and decided_at is null;

create index moderation_reviews_exhausted on moderation_reviews(decided_at,id) where state='EXHAUSTED';
create index moderation_reviews_retention on moderation_reviews(coalesce(resolved_at,decided_at),id)
    where (evidence is not null or reviewed_text is not null or explanation is not null or review_asset is not null)
      and (appealed_at is null or resolved_at is not null);
create index moderation_reviews_account on moderation_reviews(owner_id);
create index moderation_reviews_reviewer on moderation_reviews(reviewer_id) where reviewer_id is not null;
create index moderation_access_reviewer on moderation_appeal_access(reviewer_id) where reviewer_id is not null;
create index moderation_access_retention on moderation_appeal_access(accessed_at);

-- Legacy clients sent a free-form reason. Never infer asset-wide action from user text.
alter table reports add column round_photo boolean not null default false
    check (not round_photo or target_type='ROUND');

-- A retried check remains hidden until a terminal verdict. Invited observations stay visible.
alter table moderation_reviews add column hold_for_review boolean not null default false;
create index moderation_reviews_failure_holds on moderation_reviews(target_id,surface,revision)
    where hold_for_review and state in ('EXHAUSTED','QUEUED','PROCESSING');
create or replace view moderation_holds as
select target_id,surface,revision from moderation_reviews
where (state='REMOVED' and resolution is distinct from 'OVERTURNED')
   or (hold_for_review and state in ('EXHAUSTED','QUEUED','PROCESSING'));
