#!/usr/bin/env python3
"""Check a client's brand.json and landing.json (clients/brand.schema.json, clients/landing.schema.json).

  python3 scripts/check-brand.py                 every clients/<slug>/ that has a brand.json
  python3 scripts/check-brand.py <client dir>... those folders (also a folder outside clients/, e.g. the wizard's)

Standard library only (CI and the generator run it without installing anything). It interprets the two schema files
themselves, so they stay the only definition the control plane copies; the keywords used there are the ones
supported here (a keyword this checker does not know is an error, so the schemas cannot drift past it). Then what a
schema cannot say:
  - slug = the folder name (for a folder under clients/), build.json's apiOrigin = brand.json's, and a generated
    brand.ts says exactly what brand.json says;
  - every asset and image named exists under public/student/ (the favicon also under public/dashboard/);
  - landing: section ids unique, at most 4 navbar links, `follow` theme needs a dark palette, `#id` links point at
    a section, and the colour contrast of each palette (ink 7:1, body, brandText, onAccent 4.5:1).
Exit 0 = all good; 1 = problems, one line each ("<file>: <where>: <what>").
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLIENTS = ROOT / 'clients'
SCHEMAS = {'brand.json': CLIENTS / 'brand.schema.json', 'landing.json': CLIENTS / 'landing.schema.json'}
KNOWN = {'$schema', '$id', 'title', 'description', 'type', 'const', 'enum', 'pattern', 'minLength', 'maxLength',
         'minimum', 'maximum', 'required', 'properties', 'additionalProperties', 'propertyNames', 'items',
         'minItems', 'maxItems', 'oneOf', 'not', '$ref', '$defs'}
TYPES = {'object': dict, 'array': list, 'string': str, 'null': type(None)}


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
            ok = (isinstance(value, int) and not isinstance(value, bool)) if kind == 'integer' else \
                isinstance(value, TYPES[kind])
            if not ok:
                return out + [f'{where}: must be {kind}']
        if 'const' in schema and value != schema['const']:
            out.append(f'{where}: must be {json.dumps(schema["const"])}')
        if 'enum' in schema and value not in schema['enum']:
            out.append(f'{where}: must be one of {schema["enum"]}')
        if isinstance(value, str):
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
            if len(passing) != 1:
                # report the option that matched the object's own "type" field, else the closest one
                typed = [r for option, r in zip(schema['oneOf'], results)
                         if isinstance(value, dict) and self._const_type(option) == value.get('type')]
                out += typed[0] if typed else min(results, key=len) if not passing else [f'{where}: ambiguous']
        return out

    def _const_type(self, option):
        option = self.resolve(option['$ref']) if '$ref' in option else option
        return option.get('properties', {}).get('type', {}).get('const')


def _luminance(hex_colour):
    channels = [int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def contrast(a, b):
    hi, lo = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


CONTRAST_RULES = (('ink', 'surface', 7.0), ('body', 'surface', 4.5), ('brandText', 'surface', 4.5),
                  ('onAccent', 'accent', 4.5), ('ink', 'surfaceAlt', 4.5))


def check_client(folder: Path):
    problems = []

    def problem(name, text):
        problems.append(f'{folder.name}/{name}: {text}')

    data = {}
    for name, schema_path in SCHEMAS.items():
        path = folder / name
        if not path.is_file():
            if name == 'brand.json':
                problem(name, 'missing')
            continue
        try:
            data[name] = json.loads(path.read_text(encoding='utf-8'))
        except (ValueError, UnicodeDecodeError) as exc:
            problem(name, f'not valid JSON ({exc.__class__.__name__})')
            continue
        checker = Checker(json.loads(schema_path.read_text(encoding='utf-8')))
        problems += [f'{folder.name}/{name}: {e}' for e in checker.errors(checker.root, data[name])]
    if problems or 'brand.json' not in data:
        return problems

    brand = data['brand.json']
    public = folder / 'public'
    if folder.parent.resolve() == CLIENTS.resolve() and brand['slug'] != folder.name:
        problem('brand.json', f'slug "{brand["slug"]}" is not the folder name "{folder.name}"')
    brand_ts = folder / 'brand.ts'
    if brand_ts.is_file() and (folder / 'GENERATED').is_file():
        import importlib.util
        spec = importlib.util.spec_from_file_location('new_client', ROOT / 'scripts' / 'new_client.py')
        generator = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(generator)
        if brand_ts.read_text(encoding='utf-8') != generator.brand_ts(brand):
            problem('brand.ts', 'differs from brand.json (edit brand.json, then run scripts/new_client.py --update)')
    build = folder / 'build.json'
    if build.is_file() and json.loads(build.read_text()).get('apiOrigin') != brand['apiOrigin']:
        problem('build.json', 'apiOrigin differs from brand.json (the generator writes both; regenerate)')
    for key, asset in brand['assets'].items():
        if not (public / 'student' / asset.lstrip('/')).is_file():
            problem('brand.json', f'assets.{key}: public/student{asset} does not exist')
    if not (public / 'dashboard' / brand['assets']['favicon'].lstrip('/')).is_file():
        problem('brand.json', f'assets.favicon: public/dashboard{brand["assets"]["favicon"]} does not exist')

    landing = data.get('landing.json')
    if landing:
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
        portrait = landing['hero']['portrait']
        for key in ('src', 'fallback'):
            if key in portrait and not (public / 'student' / portrait[key].lstrip('/')).is_file():
                problem('landing.json', f'hero.portrait.{key}: public/student{portrait[key]} does not exist')
        for mode, roles in landing['palette'].items():
            for fg, bg, need in CONTRAST_RULES:
                ratio = contrast(roles[fg], roles[bg])
                if ratio < need:
                    problem('landing.json', f'palette.{mode}: {fg} on {bg} has contrast {ratio:.2f}:1, needs {need}:1')
    return problems


def main(argv):
    folders = [Path(a) for a in argv] if argv else sorted(p.parent for p in CLIENTS.glob('*/brand.json'))
    problems = []
    for folder in folders:
        problems += check_client(folder)
    for line in problems:
        print(line)
    if not problems:
        print(f'check-brand: ok ({len(folders)} client folder(s) with brand.json)')
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
