"""scripts/check-nginx-csp.py: the inline-script hashes of the student/staff index.html are exactly the 'sha256-...'
sources of the nginx policies (CI job "release guards": python3 -m unittest discover -s scripts/tests; the same
script also runs in the "nginx templates" job). Standard library only.

Recomputes the hash of EVERY inline <script> in frontend/index.html and dashboard/index.html here, independently of
the checker's own regex, so a checker that silently stopped finding scripts would fail too.
"""
import base64
import hashlib
import importlib.util
import re
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
SPEC = importlib.util.spec_from_file_location("check_nginx_csp", ROOT / "scripts" / "check-nginx-csp.py")
csp = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(csp)  # defines functions only; the checks run under __main__

SITES = {"frontend.conf": ROOT / "frontend" / "index.html", "dashboard.conf": ROOT / "dashboard" / "index.html"}


class _Scripts(HTMLParser):
    """Inline <script> bodies by an HTML parser (a second, independent reading of the file)."""

    def __init__(self, text):
        super().__init__(convert_charrefs=False)
        self.text, self.bodies, self._open = text, [], None
        self._lines = [0]
        for line in text.splitlines(keepends=True):
            self._lines.append(self._lines[-1] + len(line))
        self.feed(text)

    def _offset(self):
        line, col = self.getpos()
        return self._lines[line - 1] + col

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            end = self.text.index(">", self._offset()) + 1
            self._open = None if any(k == "src" for k, _ in attrs) else end

    def handle_endtag(self, tag):
        if tag == "script" and self._open is not None:
            self.bodies.append(self.text[self._open:self._offset()])
            self._open = None


def sha(body):
    return "'sha256-" + base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode() + "'"


def policy_hashes(conf):
    text = (ROOT / "deploy" / "nginx" / conf).read_text(encoding="utf-8")
    pols = re.findall(r'add_header\s+Content-Security-Policy\s+"([^"]*)"', text)
    return [set(re.findall(r"'sha256-[A-Za-z0-9+/=]+'", p)) for p in pols]


class InlineScriptHashes(unittest.TestCase):
    def test_every_policy_lists_exactly_the_inline_script_hashes(self):
        for conf, html in SITES.items():
            want = {sha(b) for b in _Scripts(html.read_text(encoding="utf-8")).bodies}
            pols = policy_hashes(conf)
            self.assertTrue(pols, f"{conf}: no Content-Security-Policy header")
            for have in pols:
                self.assertEqual(have, want, f"{conf} must list exactly the sha256 of every inline <script> in "
                                             f"{html.relative_to(ROOT)} (recompute and update the policy)")

    def test_checker_agrees_with_the_independent_parse(self):
        for html in SITES.values():
            text = html.read_text(encoding="utf-8")
            self.assertEqual(csp.inline_script_hashes(html), {sha(b) for b in _Scripts(text).bodies})

    def test_checker_finds_scripts_with_attributes_and_skips_external_ones(self):
        text = ('<script>a()</script><script type="module">b()</script><SCRIPT nonce="x">c()</SCRIPT >'
                '<script type="module" src="/src/main.tsx"></script><script src=x.js></script>')
        self.assertEqual(csp.inline_scripts(text), ["a()", "b()", "c()"])

    def test_checker_passes_on_the_repository(self):
        csp.errors.clear()
        csp.check_sites()
        self.assertEqual(csp.errors, [])

    def test_checker_fails_on_a_changed_inline_script(self):
        real = csp.inline_script_hashes
        try:
            csp.inline_script_hashes = lambda html: {sha("changed()")} if html.name == "index.html" else set()
            csp.errors.clear()
            csp.check_sites()
            self.assertTrue(any("missing" in e for e in csp.errors), csp.errors)
            self.assertTrue(any("stale hash" in e for e in csp.errors), csp.errors)
        finally:
            csp.inline_script_hashes = real
            csp.errors.clear()


class ErrorReportingSlot(unittest.TestCase):
    """$csp_errors: the browser error-reporting origin (docs/ERROR_MONITORING.md). Empty in the templates, so a
    server bootstrapped from them allows no reporting host; when set, it widens connect-src and nothing else."""

    POLICY = "default-src 'self'; connect-src 'self' $csp_api $csp_errors; img-src 'self'"

    def errors_for(self, sets, policy=POLICY):
        srv = csp.parse("server { " + sets + " }")[0][2]
        csp.errors.clear()
        csp.check_errors_slot("t", srv, policy)
        found = list(csp.errors)
        csp.errors.clear()
        return found

    def test_templates_set_it_empty_and_use_it_in_connect_src_only(self):
        for conf in SITES:
            text = (ROOT / "deploy" / "nginx" / conf).read_text(encoding="utf-8")
            self.assertEqual(re.findall(r'^\s*set \$csp_errors "(.*)";', text, re.M), [""], conf)
            policy = re.findall(r'add_header\s+Content-Security-Policy\s+"([^"]*)"', text)[0]
            self.assertEqual([d.split()[0] for d in policy.split(";") if "$csp_errors" in d], ["connect-src"], conf)

    def test_empty_slot_in_connect_src_passes(self):
        self.assertEqual(self.errors_for('set $csp_errors "";'), [])

    def test_a_reporting_host_in_the_template_fails(self):
        self.assertTrue(self.errors_for('set $csp_errors "https://errors.example.com";'))

    def test_missing_or_repeated_set_fails(self):
        self.assertTrue(self.errors_for(""))
        self.assertTrue(self.errors_for('set $csp_errors ""; set $csp_errors "";'))

    def test_slot_outside_connect_src_fails(self):
        self.assertTrue(self.errors_for('set $csp_errors "";', "connect-src 'self'; img-src 'self' $csp_errors"))
        self.assertTrue(self.errors_for('set $csp_errors "";', "connect-src 'self'"))
        self.assertTrue(self.errors_for(
            'set $csp_errors "";', "connect-src 'self' $csp_errors; script-src 'self' $csp_errors"))


class VStreamSlots(unittest.TestCase):
    """$csp_player / $csp_upload: empty in the templates, each in its one directive."""

    def errors_for(self, conf, old, new):
        real = csp.template_text
        text = real(conf)
        self.assertIn(old, text, f"{conf}: the test's anchor {old!r} is gone; update the test")
        try:
            csp.template_text = lambda c: text.replace(old, new) if c == conf else real(c)
            csp.errors.clear()
            csp.check_sites()
            return list(csp.errors)
        finally:
            csp.template_text = real
            csp.errors.clear()

    def test_an_origin_in_a_template_fails(self):
        for conf, var in (("frontend.conf", "$csp_player"), ("dashboard.conf", "$csp_player"),
                          ("dashboard.conf", "$csp_upload")):
            found = self.errors_for(conf, f'set {var} "";', f'set {var} "https://video.example.com";')
            self.assertTrue(any(f"set {var}" in e for e in found), (conf, var, found))

    def test_a_slot_in_another_directive_fails(self):
        for conf, var in (("frontend.conf", "$csp_player"), ("dashboard.conf", "$csp_upload")):
            found = self.errors_for(conf, "script-src 'self'", f"script-src 'self' {var}")
            self.assertTrue(any(var in e and "only" in e for e in found), (conf, var, found))


class RequiredDirectives(unittest.TestCase):
    """No 'unsafe-inline' script; object-src 'none', base-uri 'self'/'none' and frame-ancestors in every server-level
    policy. Each case feeds the checker a modified copy of a real template."""

    def errors_with(self, conf, old, new):
        real = csp.template_text
        text = real(conf)
        self.assertIn(old, text, f"{conf}: the test's anchor {old!r} is gone; update the test")
        try:
            csp.template_text = lambda c: text.replace(old, new) if c == conf else real(c)
            csp.errors.clear()
            csp.check_sites()
            return list(csp.errors)
        finally:
            csp.template_text = real
            csp.errors.clear()

    def test_unsafe_inline_in_script_src_fails(self):
        for conf in ("frontend.conf", "dashboard.conf", "api.conf"):
            found = self.errors_with(conf, "script-src 'self'", "script-src 'self' 'unsafe-inline'")
            self.assertTrue(any("'unsafe-inline'" in e for e in found), (conf, found))

    def test_unsafe_inline_in_default_src_without_script_src_fails(self):
        csp.errors.clear()
        csp.check_header("t", csp.RO, ["default-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'", "always"])
        found = list(csp.errors)
        csp.errors.clear()
        self.assertTrue(any("'unsafe-inline'" in e for e in found), found)

    def test_unsafe_inline_in_style_src_still_passes(self):
        csp.errors.clear()
        csp.check_header("t", csp.RO, ["script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'", "always"])
        found = list(csp.errors)
        csp.errors.clear()
        self.assertEqual(found, [])

    def test_missing_or_weak_object_src_fails(self):
        for conf in ("frontend.conf", "dashboard.conf", "api.conf"):
            self.assertTrue(any("object-src" in e for e in self.errors_with(conf, " object-src 'none';", "")), conf)
            self.assertTrue(any("object-src" in e for e in self.errors_with(
                conf, "object-src 'none'", "object-src 'self'")), conf)

    def test_missing_or_open_base_uri_fails(self):
        for conf, value in (("frontend.conf", "'self'"), ("dashboard.conf", "'self'"), ("api.conf", "'none'")):
            self.assertTrue(any("base-uri" in e for e in self.errors_with(conf, f" base-uri {value};", "")), conf)
            self.assertTrue(any("base-uri" in e for e in self.errors_with(
                conf, f"base-uri {value}", "base-uri *")), conf)

    def test_missing_frame_ancestors_fails(self):
        for conf in ("frontend.conf", "dashboard.conf", "api.conf"):
            found = self.errors_with(conf, "; frame-ancestors 'none'\"", '"')
            self.assertTrue(any("frame-ancestors" in e for e in found), (conf, found))

    def test_unsafe_inline_in_script_src_elem_or_attr_fails(self):
        for added in ("script-src-elem 'self' 'unsafe-inline'; ", "script-src-attr 'unsafe-inline'; "):
            found = self.errors_with("frontend.conf", "style-src 'self'", added + "style-src 'self'")
            self.assertTrue(any(added.split()[0] + " allows 'unsafe-inline'" in e for e in found), (added, found))

    def test_elem_and_attr_fall_back_to_script_src_then_default_src(self):
        for policy in ("default-src 'unsafe-inline'; script-src-elem 'self'",
                       "script-src 'unsafe-inline'; script-src-elem 'self'; script-src-attr 'none'"):
            self.assertTrue(self.policy_errors(policy), policy)
        self.assertEqual(self.policy_errors(
            "default-src 'unsafe-inline'; script-src 'self'; style-src 'self'"), [])

    def test_upper_case_keywords_fail(self):
        found = self.errors_with("frontend.conf", "script-src 'self'", "script-src 'self' 'UNSAFE-INLINE'")
        self.assertTrue(any("'unsafe-inline'" in e for e in found), found)
        found = self.errors_with("dashboard.conf", "script-src 'self'", "script-src 'self' 'Unsafe-Eval'")
        self.assertTrue(any("'unsafe-eval'" in e for e in found), found)
        found = self.errors_with("api.conf", "script-src 'self'", "SCRIPT-SRC 'self' 'UNSAFE-INLINE'")
        self.assertTrue(any("'unsafe-inline'" in e for e in found), found)

    def test_a_location_with_its_own_open_policy_fails(self):
        loc = ('location /x/ { add_header Content-Security-Policy "default-src *; script-src *" always; }\n'
               '    location / {')
        found = self.errors_with("frontend.conf", "location / {", loc)
        for need in ("object-src", "base-uri", "frame-ancestors"):
            self.assertTrue(any("location /x/" in e and need in e for e in found), (need, found))

    def test_protected_media_is_exempt_only_on_the_api(self):
        loc = ('location /protected-media/ { add_header Content-Security-Policy '
               '"frame-ancestors https://example.com" always; }\n    location / {')
        found = self.errors_with("frontend.conf", "location / {", loc)
        self.assertTrue(any("location /protected-media/" in e and "object-src" in e for e in found), found)
        found = self.errors_with("api.conf", 'add_header Content-Security-Policy "frame-ancestors https://',
                                 'add_header Content-Security-Policy "img-src https://')
        self.assertTrue(any("protected-media" in e and "frame-ancestors" in e for e in found), found)

    def test_frame_ancestors_naming_an_origin_fails_at_server_level(self):
        for conf in ("frontend.conf", "dashboard.conf", "api.conf"):
            found = self.errors_with(conf, "frame-ancestors 'none'\"", 'frame-ancestors https://evil.example"')
            self.assertTrue(any("frame-ancestors" in e for e in found), (conf, found))

    def test_a_semicolon_in_a_csp_variable_fails(self):
        found = self.errors_with("frontend.conf", 'set $csp_media "";', 'set $csp_media "https://a.example; script-src *";')
        self.assertTrue(any("$csp_media" in e and "';'" in e for e in found), found)

    def test_lower_case_header_name_is_still_checked(self):
        found = self.errors_with("dashboard.conf", "add_header Content-Security-Policy \"default-src 'self'; script-src 'self'",
                                 "add_header content-security-policy \"default-src 'self'; script-src 'self' 'unsafe-inline'")
        self.assertTrue(any("'unsafe-inline'" in e for e in found), found)

    def test_csp_inside_an_if_block_fails(self):
        for conf in ("frontend.conf", "dashboard.conf", "api.conf"):
            for block in ('if ($http_x_debug) { add_header Content-Security-Policy "default-src *" always; }',
                          'if ($arg_a = "1") { add_header content-security-policy "default-src *"; }'):
                found = self.errors_with(conf, "location / {", block + "\n    location / {")
                self.assertTrue(any("`if " in e and "CSP must be set with add_header at server or location level" in e
                                    for e in found), (conf, block, found))

    def test_csp_inside_an_if_in_a_location_fails(self):
        found = self.errors_with("frontend.conf", "location / {",
                                 "location / {\n        if ($x) { add_header CONTENT-SECURITY-POLICY \"default-src *\"; }")
        self.assertTrue(any("location /" in e and "`if " in e for e in found), found)

    def test_more_set_headers_or_more_clear_headers_with_csp_fails(self):
        for conf in ("frontend.conf", "dashboard.conf", "api.conf"):
            for line in ("more_set_headers \"Content-Security-Policy: default-src *\";",
                         "more_set_headers -s 200 'content-security-policy: default-src *';",
                         "more_clear_headers Content-Security-Policy;",
                         "more_clear_headers 'CONTENT-SECURITY-POLICY';"):
                found = self.errors_with(conf, "location / {", line + "\n    location / {")
                self.assertTrue(any("more_" in e and "CSP must be set with add_header at server or location level" in e
                                    for e in found), (conf, line, found))

    def test_if_and_more_set_headers_without_csp_still_pass(self):
        found = self.errors_with("frontend.conf", "location / {",
                                 'if ($x) { return 404; }\n    more_set_headers "X-A: b";\n    location / {')
        self.assertEqual(found, [])

    def policy_errors(self, policy):
        csp.errors.clear()
        csp.check_header("t", csp.RO, [policy + "; object-src 'none'; base-uri 'none'; frame-ancestors 'none'", "always"])
        found = list(csp.errors)
        csp.errors.clear()
        return found


if __name__ == "__main__":
    unittest.main()
