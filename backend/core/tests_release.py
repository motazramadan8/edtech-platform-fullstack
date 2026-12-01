"""Release identity (project/release.py), migration policy (core/migration_policy.py), `manage.py release_gate`."""
import io
import json
import tempfile
from pathlib import Path
from unittest import mock

from django.core.management import call_command
from django.db.migrations.loader import MigrationLoader
from django.db import connection
from django.test import SimpleTestCase, TestCase

from core.migration_policy import blocks_deploy, classify
from project.release import read_release_version

HEAD = 'from django.db import migrations, models\n\n'


def migration(ops, marker=''):
    return f'{marker}\n{HEAD}class Migration(migrations.Migration):\n    operations = [\n        {ops},\n    ]\n'


class ReleaseVersionTests(SimpleTestCase):
    def read(self, content):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'RELEASE_VERSION'
            if content is not None:
                p.write_text(content)
            return read_release_version(p)

    def test_missing_file_is_none(self):
        self.assertIsNone(self.read(None))

    def test_valid_versions(self):
        self.assertEqual(self.read('v1.0.0\n'), 'v1.0.0')
        self.assertEqual(self.read('v0.0.0-test.1'), 'v0.0.0-test.1')

    def test_invalid_content_fails_loudly(self):
        for bad in ['', 'latest', '1.0.0', 'v1.0', 'v01.0.0', 'v1.0.0\nv2.0.0', 'v1.0.0; rm -rf /']:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.read(bad)


class MigrationPolicyTests(SimpleTestCase):
    def test_additive_operations_are_safe(self):
        for ops in [
            "migrations.CreateModel(name='X', fields=[('id', models.AutoField(primary_key=True))])",
            "migrations.AddField(model_name='x', name='n', field=models.IntegerField(null=True))",
            "migrations.AddField(model_name='x', name='n', field=models.IntegerField(db_default=0))",
            "migrations.AddField(model_name='x', name='m', field=models.ManyToManyField(to='y'))",
            "migrations.AddIndex(model_name='x', index=models.Index(fields=['n'], name='x_n'))",
        ]:
            with self.subTest(ops=ops):
                self.assertEqual(classify(migration(ops))['policy'], 'safe')

    def test_risky_operations_need_review(self):
        for ops, op in [
            ("migrations.RemoveField(model_name='x', name='n')", 'RemoveField'),
            ("migrations.RenameField(model_name='x', old_name='a', new_name='b')", 'RenameField'),
            ("migrations.DeleteModel(name='X')", 'DeleteModel'),
            ("migrations.RenameModel(old_name='X', new_name='Y')", 'RenameModel'),
            ("migrations.AlterField(model_name='x', name='n', field=models.IntegerField())", 'AlterField'),
            ("migrations.RunSQL('DROP TABLE x')", 'RunSQL'),
            ("migrations.AddField(model_name='x', name='n', field=models.IntegerField(default=0))",
             'AddField NOT NULL without db_default'),
        ]:
            with self.subTest(op=op):
                result = classify(migration(ops))
                self.assertEqual(result['policy'], 'unreviewed')
                self.assertIn(op, result['operations'])
                self.assertTrue(blocks_deploy(result))

    def test_compatible_marker_accepts_reviewed_contract_step(self):
        src = migration("migrations.RemoveField(model_name='x', name='n')",
                        '# migration-policy: compatible: v1.2.0 stopped reading x.n (expand step 0007)')
        result = classify(src)
        self.assertEqual(result['policy'], 'compatible')
        self.assertIn('v1.2.0', result['reason'])
        self.assertFalse(blocks_deploy(result))

    def test_marker_needs_a_reason(self):
        src = migration("migrations.RemoveField(model_name='x', name='n')", '# migration-policy: compatible:')
        self.assertEqual(classify(src)['policy'], 'unreviewed')

    def test_incompatible_marker_blocks_even_without_risky_ops(self):
        src = migration("migrations.AddIndex(model_name='x', index=models.Index(fields=['n'], name='x_n'))",
                        '# migration-policy: incompatible: needs a maintenance window')
        result = classify(src)
        self.assertEqual(result['policy'], 'incompatible')
        self.assertTrue(blocks_deploy(result))

    def test_every_committed_migration_parses(self):
        for path in Path(__file__).resolve().parent.parent.glob('*/migrations/[0-9]*.py'):
            with self.subTest(path=path.name):
                self.assertIn(classify(path.read_text())['policy'], {'safe', 'compatible', 'unreviewed'})


class ReleaseGateTests(TestCase):
    def run_gate(self, *args):
        out = io.StringIO()
        code = 0
        try:
            call_command('release_gate', *args, stdout=out)
        except SystemExit as exc:
            code = exc.code
        return code, json.loads(out.getvalue())

    def test_nothing_pending_passes(self):
        code, body = self.run_gate()
        self.assertEqual(code, 0)
        self.assertEqual((body['pending'], body['blocked']), ([], []))

    def pending_core_migration(self, policy):
        loader = MigrationLoader(connection)
        project_migration = loader.get_migration('core', '0001_demorecord')
        library_migration = loader.get_migration('auth', '0001_initial')
        plan = [(project_migration, False), (library_migration, False)]
        verdict = {'policy': policy, 'operations': ['RemoveField'], 'reason': 'test'}
        return (mock.patch('django.db.migrations.executor.MigrationExecutor.migration_plan', return_value=plan),
                mock.patch('core.management.commands.release_gate.classify', return_value=verdict))

    def test_unreviewed_pending_migration_blocks_with_exit_3(self):
        plan, verdict = self.pending_core_migration('unreviewed')
        with plan, verdict:
            code, body = self.run_gate()
        self.assertEqual(code, 3)
        self.assertEqual(body['blocked'], ['core.0001_demorecord'])
        library = next(m for m in body['pending'] if m['name'] == 'auth.0001_initial')
        self.assertEqual((library['source'], library['policy']), ('third-party', 'needs-review'))

    def test_compatible_pending_migration_passes(self):
        plan, verdict = self.pending_core_migration('compatible')
        with plan, verdict:
            code, body = self.run_gate()
        self.assertEqual((code, body['blocked']), (0, []))

    def test_empty_database_is_a_first_install(self):
        plan, verdict = self.pending_core_migration('unreviewed')
        with plan, verdict, mock.patch('core.management.commands.release_gate.MigrationRecorder.applied_migrations',
                                       return_value={}):
            code, body = self.run_gate()
        self.assertEqual((code, body['first_install'], body['blocked']), (0, True, []))

    def test_database_with_applied_migrations_is_never_a_first_install(self):
        # The real test database: every migration applied. The gate must protect the previous release.
        from django.db.migrations.recorder import MigrationRecorder
        self.assertTrue(MigrationRecorder(connection).applied_migrations())
        plan, verdict = self.pending_core_migration('unreviewed')
        with plan, verdict:
            code, body = self.run_gate()
        self.assertEqual((code, body['first_install'], body['blocked']), (3, False, ['core.0001_demorecord']))

    def test_one_applied_migration_is_enough_to_not_be_a_first_install(self):
        plan, verdict = self.pending_core_migration('unreviewed')
        one = {('contenttypes', '0001_initial'): object()}
        with plan, verdict, mock.patch('core.management.commands.release_gate.MigrationRecorder.applied_migrations',
                                       return_value=one):
            code, body = self.run_gate()
        self.assertEqual((code, body['first_install'], body['blocked']), (3, False, ['core.0001_demorecord']))

    def test_inventory_lists_project_and_third_party_migrations(self):
        out = io.StringIO()
        call_command('migration_inventory', stdout=out)
        items = json.loads(out.getvalue())
        names = [m['name'] for m in items]
        self.assertEqual(len(names), len(set(names)))
        self.assertLess(names.index('contenttypes.0001_initial'), names.index('auth.0001_initial'))
        sources = {m['name']: (m['source'], m['policy']) for m in items}
        self.assertEqual(sources['auth.0001_initial'], ('third-party', 'needs-review'))
        self.assertEqual(sources['core.0001_demorecord'], ('project', 'safe'))

    def test_first_install_never_blocks(self):
        plan, verdict = self.pending_core_migration('unreviewed')
        with plan, verdict:
            code, body = self.run_gate('--first-install')
        self.assertEqual((code, body['blocked']), (0, []))
