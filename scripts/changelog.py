"""Print one Markdown release section. Use '-' as the base for the first release."""
import argparse
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("previous")
parser.add_argument("revision")
parser.add_argument("--title", help="Proposed release name before tagging")
args = parser.parse_args()


def git(*options):
    return subprocess.check_output(["git", *options], text=True).strip()


end = git("rev-parse", "--verify", args.revision + "^{commit}")
if args.previous == "-":
    commits = end
    migrations = git("ls-tree", "-r", "--name-only", end)
else:
    start = git("rev-parse", "--verify", args.previous + "^{commit}")
    subprocess.run(["git", "merge-base", "--is-ancestor", start, end], check=True)
    commits = f"{start}..{end}"
    migrations = git("diff", "--no-renames", "--name-only", "--diff-filter=A", start, end)
print("##", args.title or args.revision)
print("\n### Changes\n")
print(git("log", "--first-parent", "--format=- %h %s", commits) or "No commits.")
print("\n### Project migrations introduced\n")
files = [p for p in migrations.splitlines() if "/migrations/" in p and p.startswith("backend/")
         and p.endswith(".py") and p.split("/")[-1][0].isdigit()]
print("\n".join(f"- `{p}`" for p in sorted(files)) or "None.")
