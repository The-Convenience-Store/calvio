"""Prints the licences of every crate built into the Mac app: the list, then each licence and NOTICE file once,
with the crates it came with. Fails when a crate would ship without a licence text. Reads only what is already on
this Mac. Run by package.sh."""

import json
import pathlib
import re
import subprocess
import sys
import tomllib

mac = pathlib.Path(sys.argv[1])
cargo = ["--offline", "--locked"]
target = "aarch64-apple-darwin"


def run(*args):
    return subprocess.check_output(["cargo", *args, *cargo], cwd=mac, text=True)


# `cargo tree` says what is built. `cargo metadata` also lists crates behind features that are off.
built = {tuple(line.split()[:2]) for line in run("tree", "--target", target, "-e", "normal", "--prefix", "none", "--format", "{p}").splitlines() if line}
meta = json.loads(run("metadata", "--format-version", "1", "--filter-platform", target))
packages = {(p["name"], "v" + p["version"]): p for p in meta["packages"] if p["source"]}  # ours have no source and travel under the repository's LICENSE
crates = [packages[k] for k in sorted(built & packages.keys())]

# A file that only names or links to a licence isn't its text.
FULL = re.compile(
    r"Permission is hereby granted|TERMS AND CONDITIONS FOR USE|Redistribution and use in source and binary|Mozilla Public License,? [Vv]ersion"
    r"|UNICODE LICENSE|Permission to use, copy, modify|unencumbered software released|provided .as-is.|Boost Software License|Community Data License Agreement"
)
LICENCE = ("LICENSE", "LICENCE", "COPYING", "UNLICENSE", "OFL")
NOTICE = ("COPYRIGHT", "NOTICE")

MIT = """Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE."""


def read(f):
    return f.read_text(errors="replace").strip()


def files_in(folder, license_file=None):
    """The crate's own licence and notice files. Test data and source files are not built in."""
    found = set()
    for f in folder.rglob("*"):
        inside = f.relative_to(folder).parts[:-1]
        if f.is_file() and f.suffix != ".rs" and not {"test", "tests", "resources"} & set(inside) and f.name.upper().startswith(LICENCE + NOTICE):
            found.add(f)
    if license_file:
        found.add(folder / license_file)
    return sorted(found)


def has_text(folder, license_file=None):
    """A full text at the top of the crate. One deeper down covers only the part it sits with."""
    top = [f for f in folder.iterdir() if f.is_file() and f.suffix != ".rs" and f.name.upper().startswith(LICENCE)]
    return any(FULL.search(read(f)) for f in top + ([folder / license_file] if license_file else []))


def repository(url):
    return url.rstrip("/").removesuffix(".git") if isinstance(url, str) else None


def folder_of(p):
    return pathlib.Path(p["manifest_path"]).parent


def elsewhere_on_this_mac(wanted):
    """For each repository, another crate or version of it on this Mac that carries the text."""
    found = {}
    home = pathlib.Path.home() / ".cargo"
    for manifest in sorted([*home.glob("registry/src/*/*/Cargo.toml"), *home.glob("git/checkouts/*/*/**/Cargo.toml")], reverse=True):
        try:
            url = repository(tomllib.loads(read(manifest)).get("package", {}).get("repository"))
        except tomllib.TOMLDecodeError:
            continue
        if url in wanted and url not in found and has_text(manifest.parent):
            found[url] = (manifest.parent.name, manifest.parent)
    return found


bare = [p for p in crates if not has_text(folder_of(p), p["license_file"])]
repos = {repository(p["repository"]): (f"{p['name']}-{p['version']}", folder_of(p)) for p in crates if p not in bare and p["repository"]}
repos = {**elsewhere_on_this_mac({repository(p["repository"]) for p in bare} - repos.keys() - {None}), **repos}
# A plain copy of Apache-2.0, with nobody's copyright line in it.
apache = next((read(f) for p in crates if p["name"] == "serde" for f in files_in(folder_of(p)) if f.name == "LICENSE-APACHE"), "")

texts, sources, missing = {}, [], []
for p in crates:
    name = f"{p['name']} {p['version']}"
    found = [read(f) for f in files_in(folder_of(p), p["license_file"])]
    if p in bare:
        licence = p["license"] or ""
        if repository(p["repository"]) in repos:
            other, folder = repos[repository(p["repository"])]
            found += [read(f) for f in files_in(folder)]
            sources.append(f"{name}: its repository's files, as carried by {other}")
        elif "Apache-2.0" in licence and " AND " not in licence and apache:
            found.append(apache)
            sources.append(f"{name}: the standard Apache-2.0 text")
        elif "MIT" in licence and " AND " not in licence and MIT:
            authors = f": {', '.join(p['authors'])}" if p["authors"] else ""
            found.append(f"Copyright (c) the {p['name']} authors{authors}\n\n{MIT}")
            sources.append(f"{name}: the standard MIT text")
    if not any(FULL.search(text) for text in found):
        missing.append(f"{name} ({p['license']})")
    for text in found:
        texts.setdefault(text, []).append(name)

if missing:
    sys.exit("No licence text: " + ", ".join(missing))

print("Crates in Calvio Next\n")
for p in crates:
    print(f"{p['name']} {p['version']}: {p['license'] or 'see its own file'}" + (f" ({', '.join(p['authors'])})" if p["authors"] else ""))
print("\nThese came without a licence text of their own. Each one here comes from:\n")
print("\n".join(sources))
for text, names in texts.items():
    print(f"\n{'=' * 80}\nWith {', '.join(dict.fromkeys(names))}\n{'=' * 80}\n\n{text}")
