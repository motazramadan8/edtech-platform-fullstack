#!/usr/bin/env python3
"""Check a client's brand.json and landing.json (clients/brand.schema.json; clients/landing.schema.json or, for
`"template": "editorial/1"`, clients/landing.editorial.schema.json).

  python3 scripts/check-brand.py                 every clients/<slug>/ that has a brand.json or a landing.json
  python3 scripts/check-brand.py <client dir>... those folders (also a folder outside clients/, e.g. the wizard's)

Standard library only (CI and the generator run it without installing anything). It interprets the schema files
themselves, so they stay the only definition the control plane copies; the keywords used there are the ones
supported here (a keyword this checker does not know is an error, so the schemas cannot drift past it). Then what a
schema cannot say:
  - slug = the folder name (for a folder under clients/), build.json's apiOrigin = brand.json's, and a generated
    brand.ts says exactly what brand.json says;
  - every asset and image named exists under public/student/ (the favicon also under public/dashboard/), an SVG holds
    no script, handler, external reference or entity, a raster file's bytes match its extension, and a generated
    client's public/ holds nothing else (it is served from the app's own origin);
  - landing: section ids unique, at most 4 navbar links, `follow` theme needs a dark palette, `#id` links point at
    a section, and the colour contrast of each palette (ink 7:1, body, brandText, onAccent 4.5:1);
  - editorial landing: every text is there in the language(s) the page shows, holds no e-mail, web address, phone or
    account number (contact details belong to the brand and the server's settings), and the palette's contrast.
A hand-made client (its brand.ts written by a person, no brand.json) has only its landing.json checked.
Exit 0 = all good; 1 = problems, one line each ("<file>: <where>: <what>").
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLIENTS = ROOT / 'clients'
SCHEMAS = {'brand.json': CLIENTS / 'brand.schema.json', 'landing.json': CLIENTS / 'landing.schema.json'}
EDITORIAL = 'editorial/1'  # landing.json's template
EDITORIAL_SCHEMA = CLIENTS / 'landing.editorial.schema.json'
KNOWN = {'$schema', '$id', 'title', 'description', 'type', 'const', 'enum', 'pattern', 'minLength', 'maxLength',
         'minimum', 'maximum', 'required', 'properties', 'additionalProperties', 'propertyNames', 'items',
         'minItems', 'maxItems', 'oneOf', 'not', '$ref', '$defs'}
TYPES = {'object': dict, 'array': list, 'string': str, 'null': type(None), 'boolean': bool}


class Checker:
    def __init__(self, schema):
        self.root = schema
        self._check_keywords(schema, '#')

    def _check_keywords(self, node, where):
        if isinstance(node, dict):
            unknown = set(node) - KNOWN
            if unknown and not where.endswith(('/properties', '/$defs')):
                raise SystemExit(f'check-brand: schema keyword(s) {sorted(unknown)} at {where} are not supported here')
            for key, value in node.items():
                self._check_keywords(value, f'{where}/{key}')
        elif isinstance(node, list):
            for i, value in enumerate(node):
                self._check_keywords(value, f'{where}/{i}')

    def resolve(self, ref):
        node = self.root
        for part in ref.lstrip('#/').split('/'):
            node = node[part]
        return node

    def errors(self, schema, value, where='$'):
        out = []
        if '$ref' in schema:
            out += self.errors(self.resolve(schema['$ref']), value, where)
        if 'type' in schema:
            kind = schema['type']
            if kind in ('integer', 'number'):
                ok = isinstance(value, (int, float) if kind == 'number' else int) and not isinstance(value, bool)
            else:
                ok = isinstance(value, TYPES[kind])
            if not ok:
                return out + [f'{where}: must be {kind}']
        if 'const' in schema and not _same(value, schema['const']):
            out.append(f'{where}: must be {json.dumps(schema["const"])}')
        if 'enum' in schema and not any(_same(value, option) for option in schema['enum']):
            out.append(f'{where}: must be one of {schema["enum"]}')
        if isinstance(value, str):
            try:
                value.encode('utf-8')
            except UnicodeEncodeError:
                return out + [f'{where}: has a character that is not allowed']
            if 'pattern' in schema and ('\n' in value or '\r' in value):
                out.append(f'{where}: has a line break')  # Python's $ also matches before a final newline
            if len(value) < schema.get('minLength', 0):
                out.append(f'{where}: is empty or too short')
            if 'maxLength' in schema and len(value) > schema['maxLength']:
                out.append(f'{where}: longer than {schema["maxLength"]} characters')
            if 'pattern' in schema and not re.search(schema['pattern'], value):
                out.append(f'{where}: has a form or a character that is not allowed')
        if isinstance(value, int) and not isinstance(value, bool):
            if 'minimum' in schema and value < schema['minimum'] or 'maximum' in schema and value > schema['maximum']:
                out.append(f'{where}: out of range')
        if 'not' in schema and not self.errors(schema['not'], value, where):
            out.append(f'{where}: has a form or a character that is not allowed')
        if isinstance(value, dict):
            props = schema.get('properties', {})
            for key in schema.get('required', []):
                if key not in value:
                    out.append(f'{where}: missing "{key}"')
            for key, item in value.items():
                if 'propertyNames' in schema and self.errors(schema['propertyNames'], key, where):
                    out.append(f'{where}: "{key}" is not a known name here')
                    continue
                if key in props:
                    out += self.errors(props[key], item, f'{where}.{key}')
                elif schema.get('additionalProperties') is False:
                    out.append(f'{where}: unknown field "{key}"')
                elif isinstance(schema.get('additionalProperties'), dict):
                    out += self.errors(schema['additionalProperties'], item, f'{where}.{key}')
        if isinstance(value, list):
            if len(value) < schema.get('minItems', 0):
                out.append(f'{where}: needs at least {schema["minItems"]} items')
            if 'maxItems' in schema and len(value) > schema['maxItems']:
                out.append(f'{where}: at most {schema["maxItems"]} items')
            if 'items' in schema:
                for i, item in enumerate(value):
                    out += self.errors(schema['items'], item, f'{where}[{i}]')
        if 'oneOf' in schema:
            results = [self.errors(option, value, where) for option in schema['oneOf']]
            passing = [r for r in results if not r]
            if len(passing) > 1:
                out.append(f'{where}: matches more than one form')
            elif not passing:
                # report the option that matched the object's own "type" field, else the closest one
                typed = [r for option, r in zip(schema['oneOf'], results)
                         if isinstance(value, dict) and self._const_type(option) == value.get('type')]
                out += typed[0] if typed else min(results, key=len)
        return out

    def _const_type(self, option):
        option = self.resolve(option['$ref']) if '$ref' in option else option
        return option.get('properties', {}).get('type', {}).get('const')


def _same(a, b):
    """JSON equality: True is not 1, 1 is not 1.0 for const/enum."""
    return type(a) is type(b) and a == b


SVG_NS = '{http://www.w3.org/2000/svg}'
XLINK_HREF = '{http://www.w3.org/1999/xlink}href'
SVG_ELEMENTS = frozenset({
    'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'textPath',
    'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'pattern', 'use', 'image', 'symbol',
    'title', 'desc', 'style', 'filter', 'metadata', 'switch',
    'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feConvolveMatrix', 'feDiffuseLighting',
    'feDisplacementMap', 'feDistantLight', 'feDropShadow', 'feFlood', 'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR',
    'feGaussianBlur', 'feImage', 'feMerge', 'feMergeNode', 'feMorphology', 'feOffset', 'fePointLight',
    'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence',
})
SVG_DATA_IMAGE = re.compile(r'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$')
SVG_URL = re.compile(r'url\(\s*([\'"]?)\s*([^)\'"\s]*)', re.IGNORECASE)
SVG_DOCTYPE = re.compile(r'<!DOCTYPE\b[^>\[]*>', re.IGNORECASE)  # a DOCTYPE without an internal subset


def svg_problem(data: bytes):
    """Why an uploaded SVG could run something or reach outside itself on the app's origin, or None. Parsed, then
    checked against an allowlist (pattern matching missed namespace-prefixed <s:script>): every element in the SVG
    namespace and on SVG_ELEMENTS; no on* attribute; href only #id, or a base64 png/jpeg/webp on <image>; url() only
    #id; no @import; no entity and no DOCTYPE internal subset (refused before parsing)."""
    import xml.etree.ElementTree as ET
    text = data.decode('utf-8', errors='strict') if data else ''
    if re.search(r'<!ENTITY|<\?xml-stylesheet', text, re.IGNORECASE):
        return 'an SVG with an entity or a stylesheet instruction'
    declared = re.match(r'\ufeff?\s*<\?xml[^>]*encoding\s*=\s*[\'"]([^\'"]+)', text)
    if declared and declared.group(1).lower().replace('_', '-') not in ('utf-8', 'utf8'):
        return 'an SVG that declares an encoding other than UTF-8'  # a browser would decode it differently
    if '<!DOCTYPE' in text.upper() and not SVG_DOCTYPE.search(text):
        return 'an SVG whose DOCTYPE has an internal subset'
    try:
        root = ET.fromstring(SVG_DOCTYPE.sub('', text))
    except ET.ParseError:
        return 'not a well-formed SVG'
    if root.tag != SVG_NS + 'svg':
        return 'not an SVG'
    for element in root.iter():
        if not isinstance(element.tag, str) or not element.tag.startswith(SVG_NS):
            return f'an SVG with a non-SVG element ({element.tag})'
        name = element.tag[len(SVG_NS):]
        if name not in SVG_ELEMENTS:
            return f'an SVG with a <{name}> element'
        for attr, value in element.attrib.items():
            local = attr.rsplit('}', 1)[-1]
            if local.lower().startswith('on'):
                return f'an SVG with an event handler ({local})'
            if local == 'href' or attr == XLINK_HREF:
                value = value.strip()
                if not (value.startswith('#') or (name == 'image' and SVG_DATA_IMAGE.match(value))):
                    return 'an SVG that links outside itself'
            if '\\' in value:  # presentation attributes are CSS too: u\\72l( is url( there
                return 'an SVG attribute with a backslash escape'
            if local == 'style' and '://' in value:
                return 'an SVG style that names an outside address'
            for _, target in SVG_URL.findall(value):
                if not target.startswith('#'):
                    return 'an SVG with a url() outside itself'
        if name == 'style':
            css = ''.join(element.itertext())
            if '\\' in css or '://' in css or '@import' in css.lower() or any(not t.startswith('#') for _, t in SVG_URL.findall(css)):
                return 'an SVG stylesheet that reaches outside itself'
    return None


MAX_SVG_BYTES = 100_000  # a logo or icon; a bigger SVG is an embedded photo: upload the photo itself
MAX_IMAGE_BYTES = 1_500_000  # a hero photo at 880x1100 webp is ~100 KB, png ~300 KB
MAGIC = {'.png': (b'\x89PNG\r\n\x1a\n',), '.jpg': (b'\xff\xd8\xff',), '.ico': (b'\x00\x00\x01\x00',)}


def asset_problem(path: Path):
    """Why this uploaded file must not be served from the app's own origin, or None. SVG: no script, handler,
    external reference or entity; raster: its bytes are what its name says (a page renamed .png is refused)."""
    data = path.read_bytes()
    suffix = path.suffix.lower()
    limit = MAX_SVG_BYTES if suffix == '.svg' else MAX_IMAGE_BYTES
    if len(data) > limit:
        return f'larger than {limit // 1000} KB'
    if suffix == '.svg':
        try:
            return svg_problem(data)
        except UnicodeDecodeError:
            return 'not a UTF-8 SVG'
    if suffix == '.webp':
        ok = data[:4] == b'RIFF' and data[8:12] == b'WEBP'
    elif suffix == '.avif':
        ok = data[4:8] == b'ftyp' and data[8:12] in (b'avif', b'avis')
    else:
        ok = any(data.startswith(m) for m in MAGIC.get(suffix, ()))
    return None if ok else f'not a {suffix[1:]} file'


def _luminance(hex_colour):
    channels = [int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def contrast(a, b):
    hi, lo = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


WHITE = '#ffffff'  # the standard landing writes white text on the brand and deep fills
CONTRAST_RULES = (('ink', 'surface', 7.0), ('body', 'surface', 4.5), ('brandText', 'surface', 4.5),
                  ('onAccent', 'accent', 4.5), ('ink', 'surfaceAlt', 4.5), (WHITE, 'brand', 4.5), (WHITE, 'deep', 4.5))
SHOWCASE_RULES = (('brandText', 'surfaceAlt', 4.5), ('body', 'surfaceAlt', 4.5))  # text sits on the sky gradient
EDITORIAL_RULES = (('ink', 'surface', 7.0), ('ink', 'surfaceAlt', 7.0), ('body', 'surface', 4.5), ('brand', 'surface', 4.5),
                   ('ink', 'accent', 4.5), (WHITE, 'brand', 4.5), (WHITE, 'brandDeep', 4.5), (WHITE, 'footer', 4.5),
                   (WHITE, 'finaleTop', 4.5), (WHITE, 'washBase', 4.5))
# an e-mail or handle, a web address, or digits enough for a phone, account or wallet number (the page's parser: types.ts)
CONTACT = re.compile(r'@\S|https?:|www\.|(?:\d[\s().+-]*){9,}', re.IGNORECASE)


def is_editorial(landing):
    return isinstance(landing, dict) and landing.get('template') == EDITORIAL


def editorial_texts(node, where='$'):
    """(where, {language: text}) for every text of an editorial landing."""
    if isinstance(node, dict):
        if set(node) <= {'en', 'ar'} and where != '$.footer':  # the one section whose fields are all optional
            yield where, node
        else:
            for key, value in node.items():
                yield from editorial_texts(value, f'{where}.{key}')
    elif isinstance(node, list):
        for i, value in enumerate(node):
            yield from editorial_texts(value, f'{where}[{i}]')


def editorial_problems(landing):
    shown = ('en', 'ar') if landing['language'] == 'follow' else (landing['language'],)
    for where, text in editorial_texts(landing):
        for language in shown:
            if language not in text:
                yield f'{where}: has no "{language}" text'
        for language, value in text.items():
            if CONTACT.search(value):
                yield f'{where}.{language}: must not hold contact details or payment numbers'
    roles = landing['palette']['light']
    for fg, bg, need in EDITORIAL_RULES:
        if bg in roles:  # an optional shade that is left out is mixed from the roles
            ratio = contrast(roles.get(fg, fg), roles[bg])
            if ratio < need:
                yield f'palette.light: {fg} on {bg} has contrast {ratio:.2f}:1, needs {need}:1'


def listed_files(brand, landing=None):
    """public/-relative path -> (file, field) for every file brand.json and landing.json name."""
    files = {}
    if brand:
        files = {f'student{asset}': ('brand.json', f'assets.{key}') for key, asset in brand['assets'].items()}
        files[f'dashboard{brand["assets"]["favicon"]}'] = ('brand.json', 'assets.favicon')
    if is_editorial(landing):
        files[f'student{landing["hero"]["portrait"]["src"]}'] = ('landing.json', 'hero.portrait.src')
        return files
    if landing:
        for key in ('src', 'fallback'):
            if key in landing['hero']['portrait']:
                files[f'student{landing["hero"]["portrait"][key]}'] = ('landing.json', f'hero.portrait.{key}')
        # one photo slot per levels card (the wizard's upload; without it the card shows the brand-colour placeholder)
        for i, section in enumerate(landing['sections']):
            if section.get('type') == 'levels':
                for j, item in enumerate(section['items']):
                    if 'image' in item:
                        files.setdefault(f'student{item["image"]}', ('landing.json', f'sections[{i}].items[{j}].image'))
    return files


def check_generated(folder: Path, brand, problem):
    """What ties brand.json to the folder: its slug, the generated brand.ts, build.json's apiOrigin."""
    if folder.parent.resolve() == CLIENTS.resolve() and brand['slug'] != folder.name:
        problem('brand.json', f'slug "{brand["slug"]}" is not the folder name "{folder.name}"')
    brand_ts = folder / 'brand.ts'
    if brand_ts.is_file():  # any folder with a brand.json: its brand.ts is the generated one (a moved client too)
        import importlib.util
        spec = importlib.util.spec_from_file_location('new_client', ROOT / 'scripts' / 'new_client.py')
        generator = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(generator)
        if brand_ts.read_text(encoding='utf-8') != generator.brand_ts(brand):
            problem('brand.ts', 'differs from brand.json (edit brand.json, then run scripts/new_client.py --update)')
    build = folder / 'build.json'
    if build.is_file():
        try:
            origin = json.loads(build.read_text(encoding='utf-8')).get('apiOrigin')
        except (ValueError, UnicodeDecodeError, AttributeError):
            problem('build.json', 'not valid JSON')
        else:
            if origin != brand['apiOrigin']:
                problem('build.json', 'apiOrigin differs from brand.json (the generator writes both; regenerate)')


def check_client(folder: Path):
    problems = []

    def problem(name, text):
        problems.append(f'{folder.name}/{name}: {text}')

    data = {}
    # brand.ts written by a person: there is no brand.json to check, only the landing
    hand_made = ((folder / 'brand.ts').is_file() and (folder / 'landing.json').is_file()
                 and not (folder / 'brand.json').exists() and not (folder / 'GENERATED').exists())
    for name, schema_path in SCHEMAS.items():
        path = folder / name
        if not path.is_file():
            if name == 'brand.json' and not hand_made:
                problem(name, 'missing')
            continue
        try:
            data[name] = json.loads(path.read_text(encoding='utf-8'))
        except (ValueError, UnicodeDecodeError) as exc:
            problem(name, f'not valid JSON ({exc.__class__.__name__})')
            continue
        if name == 'landing.json' and is_editorial(data[name]):
            schema_path = EDITORIAL_SCHEMA
        checker = Checker(json.loads(schema_path.read_text(encoding='utf-8')))
        problems += [f'{folder.name}/{name}: {e}' for e in checker.errors(checker.root, data[name])]
    if problems or not ('brand.json' in data or hand_made):
        return problems

    brand = data.get('brand.json')
    public = folder / 'public'
    if brand:
        check_generated(folder, brand, problem)
    for rel, where in listed_files(brand, data.get('landing.json')).items():
        path = public / rel
        if not path.is_file() or path.is_symlink():
            problem(where[0], f'{where[1]}: public/{rel} does not exist')
        elif asset_problem(path):
            problem(where[0], f'{where[1]}: public/{rel} is {asset_problem(path)}')
    if (folder / 'GENERATED').is_file() and public.is_dir():
        # a client the wizard made (GENERATED) holds in public/ exactly the files brand.json and landing.json name:
        # nothing else an upload could slip onto the app's origin. A hand-made client moved onto brand.json keeps
        # its people-committed files (no GENERATED; new_client.py --update refuses it).
        listed = set(listed_files(brand, data.get('landing.json')))
        for path in sorted(public.rglob('*')):
            if (path.is_file() or path.is_symlink()) and str(path.relative_to(public)) not in listed:
                problem('public', f'{path.relative_to(public)} is not named by brand.json or landing.json')

    landing = data.get('landing.json')
    if is_editorial(landing):
        for text in editorial_problems(landing):
            problem('landing.json', text)
    elif landing:
        ids = [s['id'] for s in landing['sections']]
        if len(ids) != len(set(ids)):
            problem('landing.json', 'sections: two sections have the same id')
        if sum(1 for s in landing['sections'] if 'nav' in s) > 4:
            problem('landing.json', 'sections: at most 4 sections may have "nav"')
        if landing['theme'] == 'follow' and 'dark' not in landing['palette']:
            problem('landing.json', 'palette.dark is required when theme is "follow"')
        href = landing['cta']['href']
        if href.startswith('#') and href[1:] not in ids:
            problem('landing.json', f'cta.href {href} names no section')
        hero = landing['hero']
        showcase = hero.get('layout', 'classic') == 'showcase'
        if showcase:
            for key in ('overlayWord', 'chips', 'features'):
                if key not in hero:
                    problem('landing.json', f'hero.{key} is required when hero.layout is "showcase"')
            if 'underline' in hero and hero['underline'] not in hero['line2']:
                problem('landing.json', 'hero.underline must be a phrase of hero.line2')
        else:
            for key in ('words', 'pillars'):
                if key not in hero:
                    problem('landing.json', f'hero.{key} is required unless hero.layout is "showcase"')
            for key in ('underline', 'overlayWord', 'chips', 'features', 'pixelAccents'):
                if key in hero:
                    problem('landing.json', f'hero.{key} needs hero.layout "showcase"')
        rules = CONTRAST_RULES + (SHOWCASE_RULES if showcase else ())
        for mode, roles in landing['palette'].items():
            for fg, bg, need in rules:
                ratio = contrast(roles.get(fg, fg), roles[bg])
                if ratio < need:
                    problem('landing.json', f'palette.{mode}: {fg} on {bg} has contrast {ratio:.2f}:1, needs {need}:1')
    return problems


def main(argv):
    folders = [Path(a) for a in argv] if argv else sorted({p.parent for name in SCHEMAS for p in CLIENTS.glob(f'*/{name}')})
    problems = []
    for folder in folders:
        problems += check_client(folder)
    for line in problems:
        print(line)
    if not problems:
        print(f'check-brand: ok ({len(folders)} client folder(s) with brand.json or landing.json)')
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
