# Vendored from the control-plane repository

`report_schema.py` and `schema/report-v1.json` are byte-identical copies of the panel's
`backend/monitoring/report_schema.py` and `backend/monitoring/schema/report-v1.json` at control-plane commit
`ef7a62b979a04f02f7e73ed9a8c2ea81312715e6` (the shared schema test vector, design/observability.md §5.3).
Never edit them here: a schema change is made in the panel first and copied over whole, with the SHA-256 values in
`tests.py` (`VENDORED_SHA256`) updated in the same commit.
