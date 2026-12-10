alter table data_exports
    add column receipt_after timestamptz,
    add column receipt_sent_at timestamptz;

create index data_exports_receipt_due on data_exports (receipt_after, id) where receipt_after is not null;
