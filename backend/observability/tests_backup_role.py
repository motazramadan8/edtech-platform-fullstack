"""Backup sessions are not load (control-plane PHASES.md O2b; owner's decision 2026-12-07).

On PostgreSQL only (CI and the local gate): real second connections hold open transactions, one as a dedicated
backup role and one as the app's own user calling itself pg_dump."""
import os
import time
import unittest

from django.db import connection
from django.test import TransactionTestCase, override_settings

from observability.stats import database_stats

ROLE = f'obs_backup_test_{os.getpid()}'  # roles are cluster-wide: one per test process


@unittest.skipUnless(connection.vendor == 'postgresql', 'PostgreSQL only')
class BackupRoleExclusionTests(TransactionTestCase):
    def setUp(self):
        import psycopg2
        self.psycopg2 = psycopg2
        self.held = []
        with connection.cursor() as c:
            c.execute(f"DROP ROLE IF EXISTS {ROLE}")
            c.execute(f"CREATE ROLE {ROLE} LOGIN PASSWORD 'test-only-backup'")

    def tearDown(self):
        for conn in self.held:
            conn.close()
        with connection.cursor() as c:
            c.execute(f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '{ROLE}'")
            c.execute(f"DROP ROLE IF EXISTS {ROLE}")

    def hold_tx(self, user=None, password=None, app_name='pg_dump'):
        """A second connection inside an open transaction, left idle in it (like a dump between COPYs)."""
        s = connection.settings_dict
        conn = self.psycopg2.connect(dbname=s['NAME'], host=s['HOST'] or None, port=s['PORT'] or None,
                                     user=user or s['USER'], password=password or s['PASSWORD'],
                                     application_name=app_name)
        cur = conn.cursor()
        cur.execute('BEGIN ISOLATION LEVEL REPEATABLE READ')
        cur.execute('SELECT 1')
        self.held.append(conn)
        return conn

    @override_settings(BACKUP_DB_ROLE=ROLE)
    def test_dedicated_backup_session_is_left_out(self):
        base = database_stats()
        self.hold_tx(ROLE, 'test-only-backup')
        time.sleep(2.2)
        d = database_stats()
        self.assertIs(d['backup_role_dedicated'], True)
        self.assertGreaterEqual(d['backup_session_s'], 2)
        self.assertIs(d['backup_overdue'], False)
        self.assertEqual(d['idle_in_tx'], base['idle_in_tx'])   # not counted
        self.assertLess(d['oldest_tx_s'], 2)                    # its 2 s transaction is not the oldest
        self.assertEqual(d['connections_used'], base['connections_used'] + 1)  # still a connection

    @override_settings(BACKUP_DB_ROLE=ROLE)
    def test_app_role_session_named_pg_dump_still_counts(self):
        base = database_stats()
        self.hold_tx(app_name='pg_dump')  # the app's own user: application_name alone never hides anything
        time.sleep(2.2)
        d = database_stats()
        self.assertEqual(d['idle_in_tx'], base['idle_in_tx'] + 1)
        self.assertGreaterEqual(d['oldest_tx_s'], 2)

    @override_settings(BACKUP_DB_ROLE=ROLE, BACKUP_EXCLUSION_MAX_S=1)
    def test_a_hung_backup_counts_again_past_the_ceiling(self):
        base = database_stats()
        self.hold_tx(ROLE, 'test-only-backup')
        time.sleep(2.2)
        d = database_stats()
        self.assertIs(d['backup_overdue'], True)
        self.assertEqual(d['idle_in_tx'], base['idle_in_tx'] + 1)
        self.assertGreaterEqual(d['oldest_tx_s'], 2)

    def test_role_equal_to_the_app_user_is_not_excluded(self):
        with override_settings(BACKUP_DB_ROLE=connection.settings_dict['USER']):
            base = database_stats()
            self.hold_tx(app_name='pg_dump')
            time.sleep(2.2)
            d = database_stats()
        self.assertIs(d['backup_role_dedicated'], False)
        self.assertIsNone(d['backup_session_s'])
        self.assertEqual(d['idle_in_tx'], base['idle_in_tx'] + 1)
        self.assertGreaterEqual(d['oldest_tx_s'], 2)

    def test_unset_role_reports_null(self):
        d = database_stats()
        self.assertIsNone(d['backup_role_dedicated'])
        self.assertIsNone(d['backup_overdue'])
