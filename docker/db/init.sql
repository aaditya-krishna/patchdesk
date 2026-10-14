-- Runs once, when the database volume is first created.
-- Integration tests and Playwright each get their own database so they never
-- touch development data or each other.
CREATE DATABASE patchdesk_test;
CREATE DATABASE patchdesk_e2e;
