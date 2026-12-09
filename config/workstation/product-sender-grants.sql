GRANT SELECT ON howuliking.measured_accounts TO howuliking_sender;
-- FOR SHARE takes a row lock while a device receipt is prepared. The sender
-- can lock the grant without permission to enable it or transfer it.
GRANT SELECT (account_id, audience_id, enabled, notice_version), UPDATE (revision)
    ON howuliking.product_consent TO howuliking_sender;
GRANT SELECT (dispatch_id, accepted_at), INSERT (dispatch_id, audience_id, activity_id), UPDATE (accepted_at)
    ON howuliking.product_push_receipts TO howuliking_sender;
GRANT SELECT (audience_id, revision), INSERT (audience_id), UPDATE (revision)
    ON howuliking.product_export_pending TO howuliking_sender;
GRANT EXECUTE ON FUNCTION howuliking.queue_product_export(uuid) TO howuliking_sender;
