ALTER TABLE events ADD COLUMN note_cipher varchar(4096);
ALTER TABLE audit_chain ALTER COLUMN note SET DATA TYPE varchar(4096);
CREATE TABLE security_alerts (
 id varchar(36) primary key,
 at_ms bigint not null,
 message varchar(160) not null,
 attempts integer not null,
 next_attempt bigint not null,
 delivered_at bigint
);
CREATE INDEX security_alert_due ON security_alerts(delivered_at,next_attempt);
