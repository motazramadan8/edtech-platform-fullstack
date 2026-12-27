# Vendored from the control-plane repository

`report_schema.py` and `schema/report-v{1,2,3,4}.json` are byte-identical copies of the panel's
`backend/monitoring/report_schema.py` and `backend/monitoring/schema/report-v{1,2,3,4}.json` at control-plane commit
`a04eb33a` (the shared schema test vectors, design/observability.md §5.3). The agent can build every version of them.
It sends `edtech-report/2` unless the server's `/etc/edtech/agent.env` sets `EDTECH_REPORT_SCHEMA=edtech-report/4`
(`agent.DEFAULT_SCHEMA`): a panel from before that commit refuses /4 whole, so the panel is deployed first.
Never edit them here: a schema change is made in the panel first and copied over whole, with the SHA-256 values in
`tests.py` (`VENDORED_SHA256`) updated in the same commit.
