# Vendored from the control-plane repository

`report_schema.py` and `schema/report-v{1,2,3}.json` are byte-identical copies of the panel's
`backend/monitoring/report_schema.py` and `backend/monitoring/schema/report-v{1,2,3}.json` at control-plane commit
`01b26357` (the merge of PR 308; the shared schema test vectors, design/observability.md §5.3). The agent sends
`rs.SCHEMA` = `edtech-report/3`; the panel still accepts /1 and /2. A panel from before that merge refuses /3: it is
deployed first, then the servers that send it.
Never edit them here: a schema change is made in the panel first and copied over whole, with the SHA-256 values in
`tests.py` (`VENDORED_SHA256`) updated in the same commit.
