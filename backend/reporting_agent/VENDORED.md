# Vendored from the control-plane repository

`report_schema.py` and `schema/report-v{1,2,3,4}.json` are byte-identical copies of the panel's
`backend/monitoring/report_schema.py` and `backend/monitoring/schema/report-v{1,2,3,4}.json` at control-plane commit
`0b081356` (PR 336, NOT merged yet: copy again from its merge; the shared schema test vectors, design/observability.md §5.3). The agent sends
`rs.SCHEMA` = `edtech-report/4`; the panel still accepts /1, /2 and /3. A panel from before that merge refuses /4: it is
deployed first, then the servers that send it.
Never edit them here: a schema change is made in the panel first and copied over whole, with the SHA-256 values in
`tests.py` (`VENDORED_SHA256`) updated in the same commit.
