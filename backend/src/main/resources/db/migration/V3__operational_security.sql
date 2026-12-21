CREATE TABLE readiness_probe (id integer primary key, writes bigint not null);
INSERT INTO readiness_probe VALUES (1,0);

CREATE TABLE rule_proposals (
 id varchar(50) primary key, rule_id varchar(32) not null references rules,
 enabled boolean not null, weight integer not null, base_version integer not null,
 proposed_by varchar(20) not null, proposed_at bigint not null,
 status varchar(12) not null, decided_by varchar(20), decided_at bigint
);

CREATE TABLE audit_chain (
 sequence_no bigint primary key, tx varchar(50), kind varchar(45) not null,
 actor varchar(25) not null, note varchar(400) not null, at_ms bigint not null,
 previous_mac varchar(64) not null, entry_mac varchar(64) not null
);
CREATE TABLE audit_anchor (id integer primary key, sequence_no bigint not null, entry_mac varchar(64) not null);
INSERT INTO audit_anchor VALUES (1,0,'');
CREATE TABLE mfa_use (username varchar(20) primary key, last_step bigint not null);
