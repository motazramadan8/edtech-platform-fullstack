# Vendored from the control-plane repository

`report_schema.py` and `schema/report-v{1,2,3,4}.json` are byte-identical copies of the panel's
`backend/monitoring/report_schema.py` and `backend/monitoring/schema/report-v{1,2,3,4}.json` at control-plane commit
`a04eb33a` (the shared schema test vectors, design/observability.md §5.3). The agent can build every version of them.
It sends `edtech-report/2` unless the server's `/etc/edtech/agent.env` sets `EDTECH_REPORT_SCHEMA=edtech-report/4`
(`agent.DEFAULT_SCHEMA`): a panel from before that commit refuses /4 whole, so the panel is deployed first.
Never edit them here: a schema change is made in the panel first and copied over whole, with the SHA-256 values in
`tests.py` (`VENDORED_SHA256`) updated in the same commit.

`learning_schema.py` is the panel's `backend/learning/document.py` (the daily learning document `edtech-learning/1`) at
control-plane commit `a39927dc`; only its import lines differ: it takes the strict JSON readers from `learning_base.py`,
which holds the parts it needs of the panel's `backend/finance/monthly_schema.py`, unchanged. The sender checks every
document with it before signing. The shared test vector of that contract is
`backend/core/test_vectors/learning_document/learning-v1.json`, a byte-identical copy of the panel's
`backend/learning/schema/learning-v1.json`. The same rule holds: change it in the panel first, then copy it over whole.
