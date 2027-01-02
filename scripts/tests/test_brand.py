"""scripts/check-brand.py and scripts/new_client.py (the onboarding wizard's brand, edtech-brand/1).

  python3 -m unittest scripts/tests/test_brand.py
"""
import contextlib
import copy
import importlib.util
import io
import json
import shutil
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXAMPLE = ROOT / 'scripts' / 'tests' / 'brand' / 'example'
EDITORIAL = json.loads((EXAMPLE.parent / 'editorial' / 'landing.json').read_text(encoding='utf-8'))


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


check_brand = load('check_brand', 'check-brand.py')
new_client = load('new_client', 'new_client.py')

PNG = b'\x89PNG\r\n\x1a\n' + b'\x00' * 16

LANDING = {
    'schema': 'edtech-landing/1', 'template': 'standard/1', 'theme': 'follow',
    'palette': {
        'light': {'brand': '#194e6b', 'brandText': '#194e6b', 'deep': '#0d2d40', 'accent': '#c9922a',
                  'onAccent': '#021732', 'surface': '#f0f7ff', 'surfaceAlt': '#e3eff9', 'ink': '#021732',
                  'body': '#3b566b'},
        'dark': {'brand': '#194e6b', 'brandText': '#8cc3e4', 'deep': '#031c35', 'accent': '#d29a2c',
                 'onAccent': '#021732', 'surface': '#021732', 'surfaceAlt': '#06223f', 'ink': '#f2f6fa',
                 'body': '#b2cade'},
    },
    'hero': {'lead': 'منصة متكاملة', 'line1': 'رحلتك', 'line2': 'تبدأ من هنا.', 'words': ['استوعب'],
             'portrait': {'src': '/iconmark.svg'.replace('.svg', '.png'), 'alt': 'المدرس'}, 'pillars': ['شرح بسيط']},
    'cta': {'label': 'سجّل الآن', 'href': '/register'},
    'marquee': None,
    'sections': [
        {'type': 'pillars', 'id': 'learn', 'nav': 'ليه', 'title': 'ليه تختار المنصة',
         'items': [{'title': 'أ', 'body': 'ب'}, {'title': 'ج', 'body': 'د'}]},
        {'type': 'checklist', 'id': 'lesson', 'title': 'كل درس', 'items': ['فيديو', 'PDF']},
    ],
    'finale': {'title': 'ابدأ الآن'},
}


def with_levels(*images):
    """The example's landing.json plus a levels section: one card per entry, with that photo path (None: none)."""
    landing = json.loads((EXAMPLE / 'landing.json').read_text(encoding='utf-8'))
    landing['sections'] = [s for s in landing['sections'] if s['type'] != 'levels']
    items = []
    for n, image in enumerate(images):
        item = {'title': f'الصف {n}', 'desc': 'وصف', 'tags': ['أساس'], 'cta': {'text': 'اشترك', 'href': '/register'}}
        if image:
            item['image'] = image
        items.append(item)
    landing['sections'].append({'type': 'levels', 'id': 'grades', 'title': 'اختر مستواك', 'items': items})
    return landing


class Folder:
    """A writable copy of the example client, optionally changed."""

    def __init__(self, test, brand_change=None, landing=None):
        self.tmp = tempfile.TemporaryDirectory()
        test.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'example'
        shutil.copytree(EXAMPLE, self.path)
        brand = json.loads((self.path / 'brand.json').read_text())
        if brand_change:
            brand_change(brand)
        (self.path / 'brand.json').write_text(json.dumps(brand))  # escaped: how a lone surrogate arrives
        if landing is not None:
            (self.path / 'public' / 'student' / 'iconmark.png').write_bytes(PNG)
            (self.path / 'landing.json').write_text(json.dumps(landing, ensure_ascii=False))

    def problems(self):
        return check_brand.check_client(self.path)


def setter(path, value):
    def change(data):
        node = data
        for key in path[:-1]:
            node = node[key]
        if value is KeyError:
            del node[path[-1]]
        else:
            node[path[-1]] = value
    return change


class CheckBrandTests(unittest.TestCase):
    def test_the_example_passes(self):
        self.assertEqual(Folder(self).problems(), [])

    def test_the_example_with_a_landing_passes(self):
        self.assertEqual(Folder(self, landing=LANDING).problems(), [])

    def test_bad_values_are_refused(self):
        cases = {
            'unknown field': (('extra',), 1),
            'missing field': (('legalName',), KeyError),
            'html in a name': (('name', 'primary'), '<script>x</script>'),
            'template literal': (('copy', 'teamName'), 'a ${b} c'),
            'control char': (('legalName',), 'a\u0007b'),
            'not hex': (('colors', 'primary'), 'red'),
            'theme token not hex': (('colors', 'theme'), {'light': {'background': 'rgba(0,0,0,.5)'}}),
            'unknown theme token': (('colors', 'theme'), {'light': {'nope': '#000000'}}),
            'shadow token': (('colors', 'theme'), {'shared': {'btn-shadow': '#000000'}}),
            'http social link': (('social', 'facebook'), 'http://facebook.com/x'),
            'javascript url': (('supportUrl',), 'javascript:alert(1)'),
            'http api origin': (('apiOrigin',), 'http://api.example.com'),
            'api origin with path': (('apiOrigin',), 'https://api.example.com/x'),
            'font css injection': (('fonts', 'body'), 'x; } body { display:none'),
            'font href elsewhere': (('fonts', 'googleFontsHref'), 'https://evil.example/css2?family=x'),
            'asset path traversal': (('assets', 'logoDark'), '/../../etc/passwd.png'),
            'bad slug': (('slug',), 'Bad_Slug'),
            'bad schema version': (('schema',), 'edtech-brand/2'),
            'bad lang': (('meta', 'lang'), 'fr'),
            'year as string': (('copy', 'rightsYear'), '2026'),
            'bool as year': (('copy', 'rightsYear'), True),
            'quote breaks an attribute': (('meta', 'description'), '0;url=https://evil.example" http-equiv="refresh'),
            'trailing newline in origin': (('apiOrigin',), 'https://api.example.com\n'),
            'trailing newline in a title': (('meta', 'title'), 'Title\n'),
            'trailing newline in an asset': (('assets', 'favicon'), '/favicon.svg\n'),
            'unbalanced font quote': (('fonts', 'body'), '"Noto, sans-serif'),
            'https without a host': (('supportUrl',), 'https://...'),
            'lone surrogate': (('legalName',), '\ud800'),
        }
        for name, (path, value) in cases.items():
            with self.subTest(name):
                self.assertNotEqual(Folder(self, setter(path, value)).problems(), [], name)

    def test_a_missing_asset_is_refused(self):
        folder = Folder(self)
        (folder.path / 'public' / 'dashboard' / 'favicon.svg').unlink()
        self.assertIn('public/dashboard/favicon.svg does not exist', '\n'.join(folder.problems()))

    def test_uploads_that_could_run_on_the_origin_are_refused(self):
        evil_svgs = ['<svg><script>alert(1)</script></svg>', '<svg onload="x()"></svg>',
                     '<svg><a href="https://evil.example">x</a></svg>', '<svg><foreignObject/></svg>',
                     '<!DOCTYPE svg [<!ENTITY x "y">]><svg/>', '<svg><use href="data:image/svg+xml,x"/></svg>',
                     '<html><script>x</script></html>',
                     '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg">'
                     '<s:script>alert(document.domain)</s:script></svg>',
                     '<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="http://www.w3.org/1999/xhtml">'
                     '<h:script>alert(1)</h:script></svg>',
                     '<svg xmlns="http://www.w3.org/2000/svg"><set attributeName="x" to="1"/></svg>',
                     '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(https://evil.example/x)"/></svg>',
                     '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example/c)</style></svg>',
                     '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:u\\72l(https://evil.example/x)"/></svg>',
                     '<svg xmlns="http://www.w3.org/2000/svg"><style>.a{fill:u\\72l(https://evil.example/x)}</style></svg>',
                     '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="u\\72l(https://e.example/a.svg#b)"/></svg>',
                     '<svg xmlns="http://www.w3.org/2000/svg"><style>rect{background-image:image-set('
                     '"https://evil.example/p.png" 1x)}</style></svg>',
                     '<?xml version="1.0" encoding="Shift_JIS"?><svg xmlns="http://www.w3.org/2000/svg"/>',
                     '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml;base64,PHN2Zz4="/></svg>']
        for body in evil_svgs:
            with self.subTest(body):
                folder = Folder(self)
                (folder.path / 'public' / 'student' / 'favicon.svg').write_text(body)
                self.assertIn('favicon', '\n'.join(folder.problems()))
        folder = Folder(self, landing=LANDING)
        (folder.path / 'public' / 'student' / 'iconmark.png').write_text('<html><script>x</script></html>')
        self.assertIn('is not a png file', '\n'.join(folder.problems()))

    def test_normal_logos_pass(self):
        ok = [
            # Figma: gradients, clip paths, url(#id), an embedded bitmap behind a pattern
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" '
            'height="10"><defs><linearGradient id="g"><stop offset="0" stop-color="#194e6b"/></linearGradient>'
            '<clipPath id="c"><rect width="10" height="10"/></clipPath><pattern id="p" width="1" height="1">'
            '<use xlink:href="#i"/></pattern><image id="i" xlink:href="data:image/png;base64,iVBORw0KGgo="/></defs>'
            '<g clip-path="url(#c)"><rect fill="url(#g)" width="10" height="10"/><rect fill="url(#p)"/></g></svg>',
            # Illustrator "Save As SVG 1.1": XML declaration, DOCTYPE without a subset, <style> with url(#id)
            '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" '
            '"http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg version="1.1" '
            'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
            'style="enable-background:new 0 0 10 10;" xml:space="preserve"><style type="text/css">'
            '.st0{fill:url(#SVGID_1_);}</style><linearGradient id="SVGID_1_"><stop offset="0"/></linearGradient>'
            '<path class="st0" d="M0 0h10v10H0z"/></svg>',
            '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg"><style><![CDATA['
            '.a{fill:#194e6b}]]></style><rect class="a" width="1" height="1"/></svg>',
        ]
        for body in ok:
            with self.subTest(body[:40]):
                folder = Folder(self)
                (folder.path / 'public' / 'student' / 'favicon.svg').write_text(body)
                self.assertEqual(folder.problems(), [])

    def test_a_generated_client_holds_only_named_files(self):
        folder = Folder(self)
        (folder.path / 'GENERATED').write_text('{}')
        (folder.path / 'public' / 'student' / 'x.html').write_text('<script>x</script>')
        self.assertIn('x.html is not named', '\n'.join(folder.problems()))

    def test_slug_must_be_the_folder_name_under_clients(self):
        with tempfile.TemporaryDirectory() as tmp:
            clients = Path(tmp)
            shutil.copytree(EXAMPLE, clients / 'other-name')
            old = check_brand.CLIENTS
            check_brand.CLIENTS = clients
            try:
                problems = check_brand.check_client(clients / 'other-name')
            finally:
                check_brand.CLIENTS = old
        self.assertIn('is not the folder name', '\n'.join(problems))

    def test_showcase_hero_rules(self):
        showcase = {'layout': 'showcase', 'overlayWord': 'GO NOW', 'pixelAccents': True, 'underline': 'من هنا.',
                    'chips': [{'icon': 'play', 'text': 'Lectures'}], 'features': [{'icon': 'target', 'text': 'Plan'}]}

        def make(**changes):
            landing = copy.deepcopy(LANDING)
            for key in ('words', 'pillars'):
                landing['hero'].pop(key)
            landing['hero'].update(showcase)
            landing['hero'].update(changes)
            return landing

        self.assertEqual(Folder(self, landing=make()).problems(), [])
        for name, landing in {
            'no chips': make(chips=None),
            'underline not in line2': make(underline='elsewhere'),
            'icon outside the set': make(chips=[{'icon': 'rocket', 'text': 'x'}]),
        }.items():
            with self.subTest(name):
                if landing['hero'].get('chips') is None:
                    del landing['hero']['chips']
                self.assertNotEqual(Folder(self, landing=landing).problems(), [], name)
        classic = copy.deepcopy(LANDING)
        classic['hero']['chips'] = showcase['chips']
        self.assertNotEqual(Folder(self, landing=classic).problems(), [], 'showcase fields need the showcase layout')

    def test_level_photos_are_named_files(self):
        landing = with_levels('/levels/first.png', None, '/levels/first.png')
        folder = Folder(self, landing=landing)
        (folder.path / 'public' / 'student' / 'iconmark.png').unlink()  # Folder's extra file; the example names none
        at = len(landing['sections']) - 1
        self.assertEqual(folder.problems(), [
            f'example/landing.json: sections[{at}].items[0].image: public/student/levels/first.png does not exist'])
        (folder.path / 'public' / 'student' / 'levels').mkdir()
        (folder.path / 'public' / 'student' / 'levels' / 'first.png').write_bytes(PNG)
        self.assertEqual(folder.problems(), [])
        (folder.path / 'GENERATED').write_text('')  # a generated client may hold it: landing.json names it
        self.assertEqual(folder.problems(), [])
        self.assertIn('student/levels/first.png', check_brand.listed_files(
            json.loads((folder.path / 'brand.json').read_text()), with_levels('/levels/first.png')))

    def test_landing_rules(self):
        cases = {
            'follow without dark': lambda d: d['palette'].pop('dark'),
            'low contrast': lambda d: d['palette']['light'].update(body='#c0c8d0'),
            'white on a pale brand': lambda d: d['palette']['light'].update(brand='#9fc5e8'),
            'duplicate ids': lambda d: d['sections'][1].update(id='learn'),
            'five navs': lambda d: d['sections'].extend(
                {'type': 'checklist', 'id': f's{i}', 'nav': 'x', 'title': 't', 'items': ['a', 'b']} for i in range(4)),
            'cta to a missing section': lambda d: d['cta'].update(href='#nowhere'),
            'missing portrait': lambda d: d['hero']['portrait'].update(src='/nope.png'),
            'unknown section type': lambda d: d['sections'].append({'type': 'video', 'id': 'v', 'title': 't'}),
            'html in a section': lambda d: d['sections'][0].update(title='<b>x</b>'),
            'external cta': lambda d: d['cta'].update(href='https://evil.example/'),
            'protocol-relative cta': lambda d: d['cta'].update(href='//1572395042'),
        }
        for name, change in cases.items():
            with self.subTest(name):
                landing = copy.deepcopy(LANDING)
                change(landing)
                self.assertNotEqual(Folder(self, landing=landing).problems(), [], name)

    def test_the_editorial_example_passes(self):
        self.assertEqual(Folder(self, landing=EDITORIAL).problems(), [])

    def test_editorial_optional_parts_can_be_left_out(self):
        for name in ('pillars', 'marquee', 'learn', 'testimonials', 'finale'):
            with self.subTest(name):
                landing = copy.deepcopy(EDITORIAL)
                del landing[name]
                self.assertEqual(Folder(self, landing=landing).problems(), [])
        self.assertEqual(Folder(self, landing={**EDITORIAL, 'footer': {}}).problems(), [])

    def test_editorial_rules(self):
        cases = {
            'missing hero': (setter(('hero',), KeyError), 'missing "hero"'),
            'standard field': (setter(('sections',), []), 'unknown field "sections"'),
            'missing language': (setter(('hero', 'lead'), {'en': 'x'}), 'hero.lead: has no "ar" text'),
            'empty text': (setter(('hero', 'lead'), {}), 'hero.lead: has no "en" text'),
            'plain string': (setter(('hero', 'lead'), 'x'), 'hero.lead: must be object'),
            'html': (setter(('hero', 'lead', 'en'), '<b>x</b>'), 'hero.lead.en'),
            'template expression': (setter(('hero', 'lead', 'en'), '${x}'), 'hero.lead.en'),
            'too long': (setter(('cta', 'label', 'en'), 'x' * 41), 'longer than 40'),
            'phone': (setter(('hero', 'lead', 'en'), 'Call +20 100 000 0000'), 'contact details'),
            'wallet, Arabic digits': (setter(('hero', 'lead', 'ar'), 'حول على ٠١٠٠٠٠٠٠٠٠٠'), 'contact details'),
            'e-mail': (setter(('hero', 'lead', 'en'), 'me@school.test'), 'contact details'),
            'missing portrait': (setter(('hero', 'portrait', 'src'), '/nope.png'), 'does not exist'),
            'outside picture': (setter(('hero', 'portrait', 'src'), 'https://x.example/a.png'), 'hero.portrait.src'),
            'outside link': (setter(('cta', 'href'), '//x.example'), 'cta.href'),
            'pale brand': (setter(('palette', 'light', 'brand'), '#9fc5e8'), 'has contrast'),
            'pale footer': (setter(('palette', 'light', 'footer'), '#9fc5e8'), 'has contrast'),
            'bad mark': (setter(('mark',), {'width': 1, 'height': 1, 'base': 'url(#x)'}), 'mark.base'),
        }
        for name, (change, expected) in cases.items():
            with self.subTest(name):
                landing = copy.deepcopy(EDITORIAL)
                change(landing)
                self.assertIn(expected, '\n'.join(Folder(self, landing=landing).problems()))

    def test_one_language_needs_only_its_texts(self):
        landing = copy.deepcopy(EDITORIAL)
        landing['language'] = 'en'
        landing['hero']['lead'] = {'en': 'x'}
        self.assertEqual(Folder(self, landing=landing).problems(), [])

    def test_a_hand_made_client_has_its_landing_checked(self):
        folder = Folder(self, landing=EDITORIAL)
        (folder.path / 'brand.json').unlink()
        self.assertIn('brand.json: missing', '\n'.join(folder.problems()))  # neither file: not a client folder
        (folder.path / 'brand.ts').write_text('export const BRAND = {};')
        self.assertEqual(folder.problems(), [])
        (folder.path / 'public' / 'student' / 'portrait.png').unlink()
        self.assertIn('portrait.png does not exist', '\n'.join(folder.problems()))
        (folder.path / 'GENERATED').write_text('{}')
        self.assertIn('brand.json: missing', '\n'.join(folder.problems()))  # the generator always writes one


class NewClientTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.clients = Path(tmp.name)
        (self.clients / '_standard-landing').mkdir()  # stands in for the template the generator looks for
        (self.clients / '_standard-landing' / 'StandardLanding.tsx').write_text('export {};')
        self.src = Folder(self, setter(('slug',), 'example-academy')).path

    def run_tool(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                code = new_client.main([*args, '--clients-dir', str(self.clients)])
            except SystemExit as exc:
                code = exc.code
        return code, out.getvalue(), err.getvalue()

    def test_create_writes_a_checked_folder(self):
        code, out, _ = self.run_tool('example-academy', '--from', str(self.src))
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)['action'], 'created')
        made = self.clients / 'example-academy'
        for rel in ('brand.json', 'brand.ts', 'build.json', 'Landing.tsx', 'GENERATED', 'i18n/ar.json',
                    'public/student/favicon.svg', 'public/dashboard/favicon.svg'):
            self.assertTrue((made / rel).is_file(), rel)
        self.assertIn('export const BRAND: BrandConfig = {', (made / 'brand.ts').read_text())
        self.assertNotIn('"apiOrigin"', (made / 'brand.ts').read_text())
        self.assertEqual(check_brand.check_client(made), [])
        (made / 'brand.ts').write_text((made / 'brand.ts').read_text().replace('Example', 'Other'))
        self.assertIn('differs from brand.json', '\n'.join(check_brand.check_client(made)))
        self.assertEqual(json.loads((made / 'build.json').read_text()), {'apiOrigin': None, 'errorReportingDsn': None})
        self.assertEqual(list(self.clients.glob('.new-*')), [])  # the temporary folder is gone

    def test_a_landing_json_gives_the_standard_landing(self):
        self.assertEqual(self.run_tool('example-academy', '--from', str(self.src))[0], 0)
        made = self.clients / 'example-academy'
        self.assertTrue((made / 'landing.json').is_file())
        self.assertIn('StandardLanding content={content}', (made / 'Landing.tsx').read_text())
        self.assertIn('../_standard-landing/StandardLanding', (made / 'Landing.tsx').read_text())
        self.assertEqual(json.loads((made / 'GENERATED').read_text())['landing'], 'edtech-landing/1')

    def test_an_editorial_landing_json_gives_the_editorial_landing(self):
        (self.src / 'landing.json').write_text(json.dumps(EDITORIAL, ensure_ascii=False))
        args = ('example-academy', '--from', str(self.src))
        self.assertEqual(self.run_tool(*args)[0], 2)  # this checkout has no such template
        (self.clients / '_editorial-landing').mkdir()
        (self.clients / '_editorial-landing' / 'EditorialLanding.tsx').write_text('export {};')
        self.assertEqual(self.run_tool(*args)[0], 0)
        made = self.clients / 'example-academy'
        self.assertIn('../_editorial-landing/EditorialLanding', (made / 'Landing.tsx').read_text())
        self.assertEqual(json.loads((made / 'GENERATED').read_text())['landing'], 'edtech-landing-editorial/1')
        self.assertEqual(check_brand.check_client(made), [])

    def test_without_the_template_a_landing_json_is_refused(self):
        (self.clients / '_standard-landing' / 'StandardLanding.tsx').unlink()
        self.assertEqual(self.run_tool('example-academy', '--from', str(self.src))[0], 2)

    def test_bad_input_writes_nothing(self):
        brand = json.loads((self.src / 'brand.json').read_text())
        brand['colors']['primary'] = 'red'
        (self.src / 'brand.json').write_text(json.dumps(brand))
        code, _, err = self.run_tool('example-academy', '--from', str(self.src))
        self.assertEqual(code, 1)
        self.assertIn('colors.primary', err)
        self.assertEqual([p.name for p in self.clients.iterdir()], ['_standard-landing'])  # only the stub: no client folder

    def test_slug_mismatch_and_bad_slug_are_refused(self):
        self.assertEqual(self.run_tool('another-one', '--from', str(self.src))[0], 1)
        self.assertEqual(self.run_tool('_template', '--from', str(self.src))[0], 2)
        self.assertEqual(self.run_tool('../escape', '--from', str(self.src))[0], 2)

    def test_existing_folders(self):
        self.assertEqual(self.run_tool('example-academy', '--from', str(self.src))[0], 0)
        self.assertEqual(self.run_tool('example-academy', '--from', str(self.src))[0], 2)  # exists, no --update
        made = self.clients / 'example-academy'
        (made / 'i18n' / 'ar.json').write_text('{"own": "text"}')
        (made / 'build.json').write_text(json.dumps({'apiOrigin': None, 'errorReportingDsn': 'https://k@e.example/1'}))
        brand = json.loads((self.src / 'brand.json').read_text())
        brand['legalName'] = 'اسم جديد'
        (self.src / 'brand.json').write_text(json.dumps(brand, ensure_ascii=False))
        code, out, _ = self.run_tool('example-academy', '--from', str(self.src), '--update')
        self.assertEqual((code, json.loads(out)['action']), (0, 'updated'))
        self.assertEqual(json.loads((made / 'brand.json').read_text())['legalName'], 'اسم جديد')
        self.assertEqual((made / 'i18n' / 'ar.json').read_text(), '{"own": "text"}')  # the client's own text kept
        self.assertEqual(json.loads((made / 'build.json').read_text())['errorReportingDsn'], 'https://k@e.example/1')

    def test_only_named_files_are_copied_and_update_drops_stale_ones(self):
        (self.src / 'public' / 'student' / 'x.html').write_text('<script>x</script>')
        self.assertEqual(self.run_tool('example-academy', '--from', str(self.src))[0], 0)
        made = self.clients / 'example-academy'
        self.assertFalse((made / 'public' / 'student' / 'x.html').exists())
        brand = json.loads((self.src / 'brand.json').read_text())
        (self.src / 'public' / 'student' / 'logo-dark.svg').rename(self.src / 'public' / 'student' / 'logo-2.svg')
        brand['assets']['logoDark'] = '/logo-2.svg'
        (self.src / 'brand.json').write_text(json.dumps(brand, ensure_ascii=False))
        self.assertEqual(self.run_tool('example-academy', '--from', str(self.src), '--update')[0], 0)
        self.assertFalse((made / 'public' / 'student' / 'logo-dark.svg').exists())  # the old logo is gone
        self.assertTrue((made / 'public' / 'student' / 'logo-2.svg').is_file())
        self.assertEqual(check_brand.check_client(made), [])

    def test_level_photos_are_copied(self):
        landing = with_levels('/levels/a.png', None)
        (self.src / 'landing.json').write_text(json.dumps(landing, ensure_ascii=False))
        (self.src / 'public' / 'student' / 'levels').mkdir()
        (self.src / 'public' / 'student' / 'levels' / 'a.png').write_bytes(PNG)
        (self.src / 'public' / 'student' / 'levels' / 'unnamed.png').write_bytes(PNG)
        self.assertEqual(self.run_tool('example-academy', '--from', str(self.src))[0], 0)
        made = self.clients / 'example-academy'
        self.assertTrue((made / 'public' / 'student' / 'levels' / 'a.png').is_file())
        self.assertFalse((made / 'public' / 'student' / 'levels' / 'unnamed.png').exists())
        self.assertEqual(check_brand.check_client(made), [])

    def test_a_hand_made_folder_is_never_overwritten(self):
        hand = self.clients / 'example-academy'
        hand.mkdir()
        (hand / 'brand.ts').write_text('// hand-made')
        self.assertEqual(self.run_tool('example-academy', '--from', str(self.src), '--update')[0], 2)
        self.assertEqual((hand / 'brand.ts').read_text(), '// hand-made')

    def test_links_in_the_input_are_refused(self):
        (self.src / 'public' / 'student' / 'leak.png').symlink_to('/etc/hosts')
        self.assertEqual(self.run_tool('example-academy', '--from', str(self.src))[0], 2)


if __name__ == '__main__':
    unittest.main()
