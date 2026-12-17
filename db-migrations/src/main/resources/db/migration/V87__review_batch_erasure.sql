-- The report-first anchor cannot efficiently locate a reviewer's batches during erasure.
create index review_batches_reviewer on review_batches(reviewer);
