-- Support period filters and stable time/ID cursors within each connection.
CREATE INDEX platform_decision_history ON platform_decisions(connection_id,created_at DESC,id DESC);
