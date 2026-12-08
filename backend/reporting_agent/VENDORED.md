# Vendored from the control-plane repository

`report_schema.py`, `schema/report-v1.json` and `schema/report-v2.json` are byte-identical copies of the panel's
`backend/monitoring/report_schema.py` and `backend/monitoring/schema/report-v{1,2}.json` at control-plane commit
`af67601cb41ede2e434cd2869656a23761e571f9` (the shared schema test vectors, design/observability.md §5.3). The agent sends
`rs.SCHEMA` = `edtech-report/2` (control-plane PR 43); the panel still accepts /1.
Never edit them here: a schema change is made in the panel first and copied over whole, with the SHA-256 values in
`tests.py` (`VENDORED_SHA256`) updated in the same commit.
