\getenv app_password TICKET_APP_PASSWORD
CREATE ROLE desk LOGIN PASSWORD :'app_password';
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE TABLE tickets (
 id integer GENERATED ALWAYS AS IDENTITY (START WITH 101) PRIMARY KEY,
 origin text UNIQUE NOT NULL,
 title text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('Bug','Access','Request','Investigation')),
 priority text NOT NULL CHECK(priority IN ('Low','Normal','High','Urgent')),
 status text NOT NULL DEFAULT 'Open' CHECK(status IN ('Open','In progress','In review','Resolved')),
 assignee text NOT NULL DEFAULT '',
 author text NOT NULL,
 summary text NOT NULL,
 steps text NOT NULL,
 mail_case int,
 sender text,
 subject text,
 question text,
 refs text[] NOT NULL DEFAULT '{}',
 created timestamptz NOT NULL DEFAULT now(),
 updated timestamptz NOT NULL DEFAULT now(),
 revision integer NOT NULL DEFAULT 1
);
CREATE TABLE activity (
 id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 ticket integer REFERENCES tickets(id) NOT NULL,
 actor text NOT NULL,
 event text NOT NULL,
 body text NOT NULL,
 created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON activity(ticket,id);
GRANT SELECT,INSERT ON tickets,activity TO desk;
GRANT UPDATE(status,priority,assignee,updated,revision) ON tickets TO desk;
