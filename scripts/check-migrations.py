"""Flag risky operations in migrations added since a PR's base commit."""
import ast
import subprocess
import sys
from pathlib import Path

risky = {"RemoveField", "DeleteModel", "RenameField", "RenameModel", "AlterField",
         "AlterModelTable", "RunSQL", "RunPython", "SeparateDatabaseAndState"}
changes = subprocess.check_output(["git", "diff", "--no-renames", "--name-status",
                                   sys.argv[1], "HEAD", "--", "backend/*/migrations/[0-9]*.py"], text=True)
errors = []
for entry in changes.splitlines():
    status, name = entry.split("\t", 1)
    if status != "A":
        errors.append(f"{name}: preserve published migration history")
        continue
    source = Path(name).read_text()
    calls = {n.func.attr for n in ast.walk(ast.parse(source))
             if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)}
    hits = sorted(risky & calls)
    if hits and not any(line.startswith("# previous-release-compatible: ") and
                        line.split(":", 1)[1].strip() for line in source.splitlines()):
        errors.append(f"{name}: {', '.join(hits)} requires a compatibility explanation")
if errors:
    sys.exit("\n".join(errors))
