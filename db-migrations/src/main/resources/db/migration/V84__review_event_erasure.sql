-- Account erasure clears reviewer attribution even for accounts with no reviews.
create index review_events_reviewer on review_events(reviewer) where reviewer is not null;
