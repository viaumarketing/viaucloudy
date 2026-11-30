#!/usr/bin/env python3
"""Checks the Markdown links of an unpacked release bundle (build-deploy-bundle.sh).

    check-bundle-links.py <unpacked bundle folder> [<repository root>]

The bundle is deploy/ flattened into one folder, without deploy/docker/ and without the rest of the repository, so
a relative link may only point at a file inside the bundle (README.md, guides/...). Links to anything else must be
absolute GitHub URLs (https://github.com/viaumarketing/viaucloudy/blob/main/<path>); those are checked against the
repository checkout. Anchors (#heading) are checked against GitHub's heading slugs in both cases.
Exits 1 and prints one line per problem.
"""
import os
import re
import sys

GITHUB_BLOB = "https://github.com/viaumarketing/viaucloudy/blob/main/"
LINK = re.compile(r"\]\(([^)\s]+)\)")
HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")


def slug(heading: str) -> str:
    """GitHub's anchor for a heading: lower case, spaces to '-', punctuation dropped."""
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading)  # [text](url) -> text
    text = re.sub(r"<[^>]+>", "", text).replace("`", "").replace("*", "").strip().lower()
    return "".join("-" if ch == " " else ch for ch in text if ch in " -_" or ch.isalnum())


def lines_outside_code(path):
    fence = False
    with open(path, encoding="utf-8") as handle:
        for number, line in enumerate(handle, 1):
            if line.lstrip().startswith("```"):
                fence = not fence
                continue
            if not fence:
                yield number, line


_anchor_cache = {}


def anchors(path):
    if path not in _anchor_cache:
        found, seen = set(), {}
        for _, line in lines_outside_code(path):
            match = HEADING.match(line)
            if match:
                base = slug(match.group(2))
                count = seen.get(base, 0)
                seen[base] = count + 1
                found.add(base if count == 0 else f"{base}-{count}")
            found.update(re.findall(r'<a\s+(?:name|id)="([^"]+)"', line))
        _anchor_cache[path] = found
    return _anchor_cache[path]


def main() -> int:
    if len(sys.argv) not in (2, 3):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    bundle = os.path.abspath(sys.argv[1])
    repo = os.path.abspath(sys.argv[2] if len(sys.argv) == 3 else ".")
    problems = checked = 0
    for folder, _, files in os.walk(bundle):
        for name in sorted(files):
            if not name.endswith(".md"):
                continue
            source = os.path.join(folder, name)
            in_comment = False
            for number, line in lines_outside_code(source):
                # Editor notes in <!-- ... --> blocks describe links, they are not links.
                if "<!--" in line:
                    in_comment = "-->" not in line
                    continue
                if in_comment:
                    in_comment = "-->" not in line
                    continue
                for target in LINK.findall(line):
                    where = f"{os.path.relpath(source, bundle)}:{number}: {target}"
                    if target.startswith(GITHUB_BLOB):
                        file, _, anchor = target[len(GITHUB_BLOB):].partition("#")
                        path = os.path.join(repo, file)
                    elif re.match(r"^[a-z][a-z0-9+.-]*:", target):
                        continue  # other web addresses, mailto:
                    else:
                        file, _, anchor = target.partition("#")
                        path = os.path.normpath(os.path.join(folder, file)) if file else source
                        if os.path.commonpath([path, bundle]) != bundle:
                            print(f"outside the bundle (use an absolute GitHub URL): {where}")
                            problems += 1
                            continue
                    checked += 1
                    if not os.path.exists(path):
                        print(f"missing file: {where}")
                        problems += 1
                    elif anchor and path.endswith(".md") and anchor not in anchors(path):
                        print(f"missing heading: {where}")
                        problems += 1
    print(f"{checked} links checked, {problems} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
